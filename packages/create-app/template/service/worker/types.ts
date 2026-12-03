import type { Env } from "../alchemy.run.ts";

export type { Env };

/** The Worker's environment: the fields `alchemy.run.ts` binds. Add one only after binding it there. */
export type AppWorkerEnvironment = Pick<Env, "ACCESS_AUD" | "ACCESS_TEAM_DOMAIN" | "APP_ENV">;
