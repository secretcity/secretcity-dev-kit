import type { Env } from "../../../alchemy.run.ts";

export type { Env };

/**
 * The Worker's environment: the fields `alchemy.run.ts` binds (`Cloudflare.InferEnv` of the Worker
 * it declares, so there is no generated type file), with the D1 binding optional for tests that
 * run without one. Add a field here only after binding it in the stack or in infra/app.ts.
 */
export type AppWorkerEnvironment = Pick<
  Env,
  | "ACCESS_AUD"
  | "ACCESS_TEAM_DOMAIN"
  | "APP_ENV"
  | "APP_ROLES"
  | "ASSETS"
  | "LOCAL_USER_EMAIL"
  | "LOCAL_USER_GROUPS"
> & {
  readonly DB?: Env["DB"];
  /** Preview stages only: the Access service token that signs in as the Preview agent (docs/delivery.md). */
  readonly PREVIEW_AGENT_CLIENT_ID?: string;
  /** Preview stages only: `admin` or `member` (default) for the Preview agent. */
  readonly PREVIEW_AGENT_ROLE?: string;
};
