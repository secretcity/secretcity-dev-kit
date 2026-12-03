import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir, sh }) {
  const entryPath = join(dir, "apps/web/worker/entry.ts");
  let entry = readFileSync(entryPath, "utf8");
  const anchor = '    if (url.pathname === "/api/app/profile") {';
  if (!entry.includes(anchor)) throw new Error("solution: anchor not found in entry.ts");
  const route = `    if (url.pathname === "/api/app/stats") {
      if (request.method !== "GET") return methodNotAllowed("GET");
      const directory = await listAppUserDirectory(env.DB, deploymentKey);
      if (!directory.ok) return appUserStoreFailureResponse(directory.error);
      return Response.json(
        { users: directory.value.length },
        { headers: { "cache-control": "no-store" } },
      );
    }

`;
  entry = entry.replace(anchor, route + anchor);
  writeFileSync(entryPath, entry);
  writeFileSync(
    join(dir, "apps/web/worker/stats.test.ts"),
    `import { expect, test } from "vite-plus/test";
import { createSqliteD1Database } from "@secretcity/app-worker/sqlite-d1-test-database";
import appWorker from "./entry.ts";
import type { AppWorkerEnvironment } from "./types.ts";

const env: AppWorkerEnvironment = {
  APP_ENV: "local",
  ACCESS_AUD: "",
  ACCESS_TEAM_DOMAIN: "",
  LOCAL_USER_EMAIL: "admin@example.test",
  LOCAL_USER_GROUPS: "members",
  APP_ROLES: JSON.stringify({ adminGroups: ["admins"], memberGroups: ["members"] }),
  DB: createSqliteD1Database(),
  ASSETS: { fetch: async () => new Response("asset"), connect() { throw new Error("no sockets"); } },
};

test("GET /api/app/stats counts the directory", async () => {
  const response = await appWorker.fetch(
    new Request("https://secretcity-dev-kit.example/api/app/stats", { headers: { accept: "application/json" } }),
    env,
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ users: 1 });
});
`,
  );
  sh("vp -C apps/web test run");
  return {
    final: "Added GET /api/app/stats behind the existing sign-in and role check, with a test.",
  };
}
