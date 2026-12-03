// The kit's side of the contract between alchemy.run.ts and your infra/app.ts. This file is the
// kit's, not yours: a kit release may add a field to the context or a name to the kit's bindings,
// and your infra/app.ts keeps working because it only imports the type from here.
import type * as Effect from "effect/Effect";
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

/** Names the kit binds itself; infra/app.ts may not bind them again. */
export const KIT_BINDINGS = [
  "APP_ENV",
  "ACCESS_TEAM_DOMAIN",
  "ACCESS_AUD",
  "APP_ROLES",
  "DB",
  "ASSETS",
  "LOCAL_USER_EMAIL",
  "LOCAL_USER_GROUPS",
  "PREVIEW_AGENT_CLIENT_ID",
  "PREVIEW_AGENT_ROLE",
];
