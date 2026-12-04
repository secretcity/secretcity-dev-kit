import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { readSignInSettings } from "@secretcity/app-worker/sign-in-settings";
import { appEnvironmentFor, stageKind, workerNameFor } from "@secretcity/app-worker/stack-stage";
import * as Effect from "effect/Effect";
import { parseDocument } from "yaml";

// A path, not a URL, so Node's file functions accept it whatever the Worker's type definitions say.
const stackFolder = dirname(fileURLToPath(import.meta.url));
const serviceYaml = join(stackFolder, "service.yaml");
const stackName = readStackName();

/** The stable stack id from service.yaml: the Alchemy stack and state id, and the Worker's name. */
function readStackName(): string {
  const { readFileSync } = process.getBuiltinModule("node:fs");
  const manifest: unknown = parseDocument(readFileSync(serviceYaml, "utf8"), {
    uniqueKeys: true,
  }).toJS();
  const id = (manifest as { id?: unknown } | null)?.id;
  if (typeof id !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
    throw new Error("Alchemy stack configuration: service.yaml must contain a valid stable id.");
  }
  return id;
}

/** True under `alchemy dev` (`vp run dev`): local state, local emulation, no account. */
const isLocalDev = process.env.ALCHEMY_DEV === "true";

/**
 * The service's Worker. Its `Env` type is inferred from this declaration (`Cloudflare.InferEnv`), so
 * there is no generated type file. Add the Worker's own resources (a queue, a bucket) in the stack
 * below and bind them in `env`; give every non-production stage its own (baseline BL-704).
 */
export const worker = Cloudflare.Worker(
  "Service",
  Effect.gen(function* () {
    const stack = yield* Alchemy.Stack;
    const kind = yield* Effect.try({
      try: () => stageKind(stack.stage, { isLocalDev }),
      catch: (error) => new Error(`alchemy.run.ts: ${(error as Error).message}`),
    }).pipe(Effect.orDie);
    const signIn = readSignInSettings(serviceYaml);
    return {
      name: workerNameFor(kind, stackName, stack.stage),
      rootDir: ".",
      main: "worker/index.ts",
      compatibility: { date: "2026-10-01" },
      observability: { enabled: true, traces: { enabled: true } },
      workersDev: { enabled: true, previewsEnabled: false },
      env: {
        APP_ENV: appEnvironmentFor(kind),
        // Your Zero Trust team, from service.yaml `access.teamDomain` (BL-502). Empty: every request
        // is refused with 503 until it is set.
        ACCESS_TEAM_DOMAIN: signIn.teamDomain,
        // The Application Audience (AUD) tag of the Access application that covers this Worker.
        // Declare the application and bind its audience here before the first deploy.
        ACCESS_AUD: "",
      },
    };
  }),
);

/** The Worker's environment, inferred from the stack (no generated types). */
export type Env = Cloudflare.InferEnv<typeof worker>;

export default Alchemy.Stack(
  stackName,
  {
    providers: Cloudflare.providers(),
    state: isLocalDev ? Alchemy.localState() : Cloudflare.state(),
  },
  Effect.gen(function* () {
    const site = yield* worker;
    return { serviceId: stackName, url: site.url };
  }),
);
