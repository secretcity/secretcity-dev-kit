/** Worker environment fields generated from cloudflare.config.ts plus the optional D1 test binding. */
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
  /** Preview mode only: the Access service token that signs in as the Preview agent (docs/delivery.md). */
  readonly PREVIEW_AGENT_CLIENT_ID?: string;
  /** Preview mode only: `admin` or `member` (default) for the Preview agent. */
  readonly PREVIEW_AGENT_ROLE?: string;
};
