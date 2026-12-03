import * as Effect from "effect/Effect";
import type { AppInfraContext } from "./context.ts";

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
 *     const uploads = yield* Cloudflare.R2.Bucket("Uploads", { name: context.name("uploads") });
 *     return { env: { UPLOADS: uploads } };
 *   });
 * }
 * ```
 *
 * Give every NEW resource a name from `context.name(...)` (a KV namespace takes `title`). It carries the
 * stage outside production, which a pull request Preview needs: the Preview plan check refuses a resource
 * with no name, because Alchemy's default name is cut from the right when it is long and can lose the stage.
 *
 * A resource that already exists in production keeps the name it has. Renaming it plans a replace, which
 * deletes the old resource and its contents. Keep the production name and name only the Preview:
 *
 * ```ts
 * const uploads = yield* Cloudflare.R2.Bucket("Uploads", {
 *   name: context.isProduction ? "<current name>" : context.name("uploads"),
 * });
 * ```
 *
 * A Preview of an app that declares an R2 bucket, a KV namespace or a Queue also needs a wider preview
 * token than record 0003 grants (Workers Scripts, D1 and the account settings only), which takes a new
 * decision record. Until then its Preview deploy fails part way, with the permission Cloudflare refused
 * (docs/previews.md, "The CI token").
 *
 * Declare each resource with `yield*` before you put it in `env`, as above. A resource that goes into `env`
 * without it is registered later and inherits the Worker's adopt setting; during a 1.x upgrade
 * (`alchemy.adoptWorker`, docs/state.md) it could then be taken over, and the plan stops.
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
 * Do not reuse a name the kit binds (`KIT_BINDINGS` in infra/context.ts). The stack refuses a
 * duplicate. What `context` holds is described by `AppInfraContext` in infra/context.ts, which the
 * kit owns and may extend.
 */
export default function appInfra(_context: AppInfraContext) {
  return Effect.succeed({ env: {} });
}
