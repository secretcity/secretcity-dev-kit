import { readFileSync } from "node:fs";
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import {
  readAppDomain,
  readSignInEmailDomains,
  readSignInSettings,
} from "@secretcity/app-worker/sign-in-settings";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { parseDocument } from "yaml";

const serviceYaml = new URL("./service.yaml", import.meta.url);
const { stackName, stateStore } = readStackSettings();

/**
 * Reads the stable app stack identity from service.yaml before Alchemy plans resources, and the
 * state store `alchemy.stateStore` selects (docs/state.md). tooling/kit/deploy.mjs reads the same
 * setting, so the store it checks for is the one this stack uses.
 */
function readStackSettings(): {
  stackName: string;
  stateStore: { backend?: string; workerName?: string; domain?: string };
} {
  const document = parseDocument(readFileSync(serviceYaml, "utf8"), { uniqueKeys: true });
  if (document.errors.length > 0) {
    throw new Error("Alchemy stack configuration: service.yaml must contain valid YAML.");
  }

  const manifest: unknown = document.toJS();
  if (
    manifest === null ||
    typeof manifest !== "object" ||
    Array.isArray(manifest) ||
    !("id" in manifest) ||
    typeof manifest.id !== "string" ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manifest.id)
  ) {
    throw new Error("Alchemy stack configuration: service.yaml must contain a valid stable id.");
  }

  const stateStore: { backend?: string; workerName?: string; domain?: string } = {};
  const alchemy = "alchemy" in manifest ? manifest.alchemy : undefined;
  const setting =
    alchemy !== null && typeof alchemy === "object" && "stateStore" in alchemy
      ? alchemy.stateStore
      : undefined;
  if (setting !== undefined && setting !== null) {
    if (typeof setting !== "object" || Array.isArray(setting)) {
      throw new Error("Alchemy stack configuration: alchemy.stateStore must be a mapping.");
    }
    for (const key of ["backend", "workerName", "domain"] as const) {
      const value = key in setting ? (setting as Record<string, unknown>)[key] : undefined;
      if (value === undefined || value === null || value === "") continue;
      if (typeof value !== "string") {
        throw new Error(`Alchemy stack configuration: alchemy.stateStore.${key} must be text.`);
      }
      stateStore[key] = value;
    }
  }

  return { stackName: manifest.id, stateStore };
}

/**
 * The app's supporting resources (docs/state.md, docs/first-deploy.md). The Worker itself is
 * uploaded by `cf deploy`; this stack owns what the Worker binds and the Access application in
 * front of it. Run it only through `vp run deploy` or `vp run infra:plan`
 * (tooling/kit/deploy.mjs), which pass the Worker's id and read the outputs back.
 */
export default Alchemy.Stack(
  stackName,
  {
    providers: Cloudflare.providers(),
    // `backend: local` keeps state in `.alchemy/state` on the machine that deploys, for an account
    // where no store hostname can be reached without an Access sign-in (docs/state.md).
    state:
      stateStore.backend === "local"
        ? Alchemy.localState()
        : Cloudflare.state({
            ...(stateStore.workerName ? { workerName: stateStore.workerName } : {}),
            ...(stateStore.domain ? { domain: stateStore.domain } : {}),
          }),
  },
  Effect.gen(function* () {
    // The Worker's immutable id (its `tag`), or "none" before the first upload. The Access
    // application can only point at a Worker that exists, so the first deploy adds it in a second
    // pass. Unset means the stack was run directly: refuse rather than plan the Access
    // application away.
    const workerId = yield* Config.String("KIT_WORKER_ID").pipe(
      Config.withDefault(""),
      Config.map((value) => value.trim()),
    );
    if (workerId === "") {
      return yield* Effect.die(
        new Error(
          "alchemy.run.ts: run it through `vp run infra:plan` or `vp run deploy`, which pass KIT_WORKER_ID.",
        ),
      );
    }
    if (workerId !== "none" && !/^[0-9a-f]{32}$/.test(workerId)) {
      return yield* Effect.die(new Error("alchemy.run.ts: KIT_WORKER_ID is not a Worker id."));
    }
    // The id of the one login method the Access application allows, found by tooling/kit/deploy.mjs:
    // the account's One-time PIN method when service.yaml `access.loginMethod` is empty (turned on
    // after a yes when the account has none), else the existing method it names, which is never
    // created or changed. No other identity provider is used, changed or removed. "missing" when a
    // plan could not find it (the deploy offers to turn PIN on, or stops).
    const loginMethodId = yield* Config.String("KIT_LOGIN_METHOD_ID").pipe(
      Config.withDefault(""),
      Config.map((value) => value.trim()),
    );

    const productionUsers = yield* Cloudflare.D1.Database("UsersProduction", {
      name: `${stackName}-users-production`,
      migrations: "./migrations",
    });
    const previewUsers = yield* Cloudflare.D1.Database("UsersPreview", {
      name: `${stackName}-users-preview`,
      migrations: "./migrations",
    });
    // Dated JSON exports of this stack's state, written by `vp run state:export` before every
    // deploy (docs/state.md). Private: no public access, no custom domain.
    const stateExports = yield* Cloudflare.R2.Bucket("StateExports", {
      name: `${stackName}-infra-state`,
    });

    // Cloudflare Access in front of the Worker and its Preview URLs. Only the people listed in
    // service.yaml `access` get through, signing in by a one-time PIN or the named login method;
    // the Worker checks the same lists again (BL-205).
    const signIn = readSignInSettings(serviceYaml);
    // The app's own hostname (service.yaml `cloudflare.domain`), which `cf deploy` attaches to the
    // Worker. The Access application covers it from the apply before that upload, so the hostname
    // is never live without Access in front of it.
    const appDomain = readAppDomain(serviceYaml);
    const people = [...signIn.roles.adminEmails, ...signIn.roles.memberEmails];
    // Optional: address domains Access also lets sign in (service.yaml access.emailDomains). Access
    // is then the outer gate only: the Worker still admits just the addresses in the lists.
    const emailDomains = readSignInEmailDomains(serviceYaml);
    const outputs = {
      serviceId: stackName,
      productionDatabaseName: productionUsers.databaseName,
      productionDatabaseId: productionUsers.databaseId,
      previewDatabaseName: previewUsers.databaseName,
      previewDatabaseId: previewUsers.databaseId,
      stateExportBucket: stateExports.bucketName,
    };
    if (workerId === "none") return { ...outputs, accessAudience: "" };

    if (people.length === 0) {
      return yield* Effect.die(
        new Error("alchemy.run.ts: service.yaml access lists nobody; add your address first."),
      );
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(loginMethodId)) {
      return yield* Effect.die(
        new Error(
          "alchemy.run.ts: the account has no login method for the app yet (One-time PIN, or the one service.yaml access.loginMethod names); `vp run infra:plan` says why.",
        ),
      );
    }
    const application = yield* Cloudflare.Access.Application("SignIn", {
      type: "self_hosted",
      name: stackName,
      destinations: [
        { type: "worker", workerId },
        { type: "preview_worker", workerId },
        ...(appDomain === "" ? [] : [{ type: "public" as const, uri: appDomain }]),
      ],
      sessionDuration: "24h",
      // Sign-in through the one login method (One-time PIN, or the one service.yaml names), and
      // nothing else: no picker, no other identity provider.
      allowedIdps: [loginMethodId],
      autoRedirectToIdentity: true,
      policies: [
        {
          decision: "allow",
          name:
            emailDomains.length === 0
              ? "People listed in service.yaml access"
              : "People listed in service.yaml access, and addresses at its email domains",
          include: [
            ...people.map((email) => ({ email })),
            ...emailDomains.map((emailDomain) => ({ emailDomain })),
          ],
        },
      ],
    });
    return { ...outputs, accessAudience: application.aud };
  }),
);
