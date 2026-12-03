// Fixture stack. It follows the kit's alchemy.run.ts (one Worker through Cloudflare.Website.Vite,
// production declares the Access application, a Preview binds its sign-in values from the
// environment) in few enough lines to read at a glance. The checker runs this program with
// recorders in place of Alchemy (packages/baseline-check/src/stack-evaluator), so it imports only
// alchemy, @alchemy.run/cloudflare and effect.
import { readFileSync } from "node:fs";
import * as Alchemy from "alchemy";
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

const serviceYaml = readFileSync(new URL("./service.yaml", import.meta.url), "utf8");
const stackName = /^id: (.+)$/m.exec(serviceYaml)?.[1] ?? "";

export const web = Cloudflare.Website.Vite(
  "Web",
  Effect.gen(function* () {
    const stack = yield* Alchemy.Stack;
    const preview = /^pr-[1-9][0-9]{0,8}$/.test(stack.stage);
    // A secret the deployer supplies, bound as a Redacted value (never plain text).
    const apiKey = yield* Effect.orDie(
      Config.Redacted("APP_API_KEY").pipe(Config.withDefault(Redacted.make(""))),
    );
    let accessAudience = "";
    if (!preview) {
      const application = yield* Cloudflare.Access.Application("SignIn", { name: stackName });
      accessAudience = application.aud as unknown as string;
    }
    const users = Cloudflare.D1.Database("Users", {
      name: preview ? `${stackName}-users-${stack.stage}` : `${stackName}-users-production`,
      migrations: "./migrations",
    });
    return {
      name: preview ? `${stackName}-${stack.stage}` : stackName,
      rootDir: "apps/web",
      main: "worker/index.ts",
      compatibility: { date: "2026-10-01" },
      observability: { enabled: true, traces: { enabled: true } },
      assets: { runWorkerFirst: ["/api/*"] },
      env: {
        APP_ENV: preview ? "preview" : "production",
        ACCESS_TEAM_DOMAIN: "https://demo-team.cloudflareaccess.com",
        ACCESS_AUD: accessAudience,
        // What appRolesBinding (@secretcity/app-worker/app-roles-binding) produces.
        APP_ROLES: JSON.stringify({ adminGroups: ["admins"], memberGroups: ["members"] }),
        DB: users,
        API_KEY: apiKey,
        // A same-Worker Durable Object class: declared here, so a Preview gets its own namespace.
        ROOM: Cloudflare.DurableObject("RoomDO"),
      },
    };
  }),
);

/** The Worker's environment, inferred from the stack. */
export type Env = Cloudflare.InferEnv<typeof web>;

export default Alchemy.Stack(stackName, { providers: Cloudflare.providers(), state: Alchemy.localState() }, Effect.gen(function* () {
  yield* web;
  return { serviceId: stackName };
}));
