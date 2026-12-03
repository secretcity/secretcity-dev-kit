import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { parse } from "yaml";
import { STATE_STORE_WORKER, stateStoreFrom } from "../../tooling/kit/deploy-steps.mjs";
import {
  REFERENCE_DOMAIN_VARIABLE,
  REFERENCE_STACK_NAME,
  REFERENCE_STAGE,
  REFERENCE_WORKER_NAME,
  isReferenceStage,
  readReferenceDomain,
} from "./stack-settings.ts";

// A path, not a URL: see alchemy.run.ts in the repository root.
const serviceYaml = fileURLToPath(new URL("../../service.yaml", import.meta.url));

/**
 * The state store `service.yaml` `alchemy.stateStore` selects, read by the function the kit's
 * guarded commands read it with (`stateStoreFrom`), from the same service.yaml the app stack reads.
 * So this stack's state, its export before an apply and its lock all use the store the app uses.
 */
const stateStore = stateStoreFrom(parse(readFileSync(serviceYaml, "utf8")) ?? {});

/**
 * What the guarded commands read from the stack handle (`handle.stackSettings`, see the kit's
 * alchemy.run.ts and tooling/kit/infra-stacks.mjs): the stack's name, the state store it read, and
 * `adoptWorker`. `adoptWorker` is always undefined here: the reference site never adopts anything, so
 * `vp run infra:plan --stack reference` and `infra:apply <code> --stack reference` refuse a plan that
 * has an adopted row or one that may adopt when it is applied (tooling/kit/infra-adopt.mjs).
 */
export const stackSettings = {
  stackName: REFERENCE_STACK_NAME,
  stateStore,
  adoptWorker: undefined,
};

/**
 * The reference site's own Alchemy stack (docs/reference-site.md). It is separate from the app
 * stack in the repository root on purpose:
 *
 * - Public. No Access application, no sign-in, no D1 database, no R2 bucket, no KV, no queue, no
 *   secret, no binding of any kind. The site is static pages with sample data.
 * - One stage, `prod`. It never makes a `pr-<n>` stage, and it refuses any other stage.
 * - Fixed names (`stack-settings.ts`), different from the app's, so the two stacks never share or
 *   touch a resource. Nothing is adopted.
 * - Built from the `release` branch, which the owner moves to each release tag, and applied by the
 *   owner.
 *
 * Run it only through the kit's scripts: `vp -C apps/reference run plan` (offline, no account) and the
 * guarded apply (docs/reference-site.md).
 */
export const site = Cloudflare.Website.Vite(
  "Reference",
  Effect.gen(function* () {
    if (process.env.ALCHEMY_DEV === "true") {
      return yield* Effect.die(
        new Error(
          "alchemy.run.ts: the reference site has no local dev mode; run `vp dev` in apps/reference to see it.",
        ),
      );
    }
    const stack = yield* Alchemy.Stack;
    if (!isReferenceStage(stack.stage)) {
      return yield* Effect.die(
        new Error(
          `alchemy.run.ts: the reference site has the ${REFERENCE_STAGE} stage only, not ${stack.stage}. It never deploys a Preview.`,
        ),
      );
    }
    const requested = yield* Effect.orDie(
      Config.String(REFERENCE_DOMAIN_VARIABLE).pipe(
        Config.withDefault(""),
        Config.map((value) => value.trim()),
      ),
    );
    const customDomain = yield* Effect.try({
      try: () => readReferenceDomain(requested),
      catch: (error) => new Error(`alchemy.run.ts: ${(error as Error).message}`),
    }).pipe(Effect.orDie);

    return {
      name: REFERENCE_WORKER_NAME,
      rootDir: ".",
      // No `main`: the build is static assets only, so no Worker code is uploaded and Cloudflare's
      // asset layer answers every request. Nothing runs before it (no `runWorkerFirst`).
      compatibility: { date: "2026-10-01" },
      observability: { enabled: true },
      // The workers.dev address stays on; version preview URLs are off, so the one address that
      // exists besides the custom domain is the stable one.
      workersDev: { enabled: true, previewsEnabled: false },
      // Off unless the person sets KIT_REFERENCE_DOMAIN. Alchemy makes the DNS record and the
      // certificate itself; the kit never writes a DNS record. Off is `null`, not "left out":
      // leaving the property out makes Alchemy ignore custom domains (Alchemy 2.0.0-beta.85,
      // Workers/Worker.ts), so a domain once attached would stay after an apply without the value;
      // `null` detaches every custom domain.
      domain: customDomain === "" ? null : customDomain,
      assets: { notFoundHandling: "single-page-application" as const },
      memo: {
        // The pages show the kit's own files in their Code view and read the release from the
        // root package.json, so a change to any of them rebuilds the site.
        include: [
          "**/*",
          "../../package.json",
          "../../packages/ui/src/**",
          "../../packages/baseline-check/fixtures/patterns/**",
        ],
        lockfile: true,
      },
    };
  }),
);

/**
 * The stack: the one Worker. State goes to the store service.yaml selects, as the app stack's does
 * (the account's shared store by default), under this stack's own name, so the two never share a
 * state path.
 */
export default Alchemy.Stack(
  REFERENCE_STACK_NAME,
  {
    providers: Cloudflare.providers(),
    state:
      stateStore.backend === "local"
        ? Alchemy.localState()
        : Cloudflare.state({
            ...(stateStore.workerName && stateStore.workerName !== STATE_STORE_WORKER
              ? { workerName: stateStore.workerName }
              : {}),
            ...(stateStore.domain ? { domain: stateStore.domain } : {}),
          }),
  },
  Effect.gen(function* () {
    const reference = yield* site;
    return {
      serviceId: REFERENCE_STACK_NAME,
      url: reference.url,
    };
  }),
);
