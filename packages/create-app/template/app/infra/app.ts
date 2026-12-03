import * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

/**
 * What the stack tells your app file about the stage it is building.
 *
 * - `stage`: `prod`, `pr-<n>` for a pull request Preview, or the local stage `alchemy dev` uses.
 * - `isProduction`: true only for the `prod` stage.
 * - `isLocal`: true under `alchemy dev` (vp run dev), where resources are local emulations.
 * - `name(base)`: a resource name that is safe to create in this stage: `<service id>-<base>` in
 *   production and `<service id>-<base>-<stage>` elsewhere, so a Preview never shares a resource
 *   with production (baseline BL-704).
 */
export interface AppInfraContext {
  readonly stage: string;
  readonly isProduction: boolean;
  readonly isLocal: boolean;
  name(base: string): string;
  secret(name: string): Effect.Effect<Redacted.Redacted<string>>;
}

/**
 * Your app's own Cloudflare resources and Worker bindings. This file is yours: the kit never
 * overwrites it when you take a kit release, and you never need to edit `alchemy.run.ts`, which is
 * a kit file. Return the bindings in `env`; each one is added to the Worker's `env` under the same
 * name and flows into the Worker's `Env` type, so `env.UPLOADS` is typed in the Worker with no
 * generated file. A resource you declare here is created, changed and destroyed by the same plan
 * as the rest of the app (docs/architecture.md; the `add-resource` skill walks through it).
 *
 * ```ts
 * import * as Cloudflare from "@alchemy.run/cloudflare";
 *
 * export default function appInfra(context: AppInfraContext) {
 *   return Effect.gen(function* () {
 *     const uploads = yield* Cloudflare.R2.Bucket("Uploads");
 *     return { env: { UPLOADS: uploads } };
 *   });
 * }
 * ```
 *
 * A secret (an API key) is bound with `context.secret`, never written in this file:
 *
 * ```ts
 * export default function appInfra(context: AppInfraContext) {
 *   return Effect.gen(function* () {
 *     const apiKey = yield* context.secret("APP_API_KEY");
 *     return { env: { API_KEY: apiKey } };
 *   });
 * }
 * ```
 *
 * Do not reuse the names the kit binds: APP_ENV, ACCESS_TEAM_DOMAIN, ACCESS_AUD, APP_ROLES, DB,
 * ASSETS, LOCAL_USER_EMAIL, LOCAL_USER_GROUPS, PREVIEW_AGENT_CLIENT_ID, PREVIEW_AGENT_ROLE. The
 * stack refuses a duplicate.
 */
export default function appInfra(_context: AppInfraContext) {
  return Effect.succeed({ env: {} });
}
