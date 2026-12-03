// Adversarial review probes, round 2, for the app route hook (pull request 7): the administration
// gate and the kit-page guard compare the exact path, while the client router matches any letter
// case. A failing test is a finding in the round 2 verification report.
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { createSqliteD1Database } from "@secretcity/app-worker/sqlite-d1-test-database";
import appWorker from "./entry.ts";
import type { AppWorkerEnvironment } from "./types.ts";

const seen = vi.hoisted(() => ({ paths: [] as string[] }));
vi.mock("./app/routes.ts", () => ({
  appRoutes: [
    ({ url }: { url: URL }) => {
      seen.paths.push(url.pathname);
      return new Response("answered by an app route");
    },
  ],
}));

const environment = (groups: string): AppWorkerEnvironment => ({
  APP_ENV: "local",
  ACCESS_AUD: "",
  ACCESS_TEAM_DOMAIN: "",
  LOCAL_USER_EMAIL: "person@example.test",
  LOCAL_USER_GROUPS: groups,
  APP_ROLES: JSON.stringify({ adminGroups: ["admins"], memberGroups: ["members"] }),
  DB: createSqliteD1Database(),
  ASSETS: {
    fetch: async () => new Response("static asset"),
    connect() {
      throw new Error("unexpected");
    },
  },
});
const get = (env: AppWorkerEnvironment, path: string, accept = "application/json") =>
  appWorker.fetch(new Request(`https://app.example${path}`, { headers: { accept } }), env);

describe("review probes, round 2: path variants", () => {
  beforeEach(() => {
    seen.paths.length = 0;
  });

  test.each(["/api/Admin/report", "/api/ADMIN/report", "/api/%61dmin/report"])(
    "a member's request to %s is refused before any app route",
    async (path) => {
      const response = await get(environment("members"), path);
      expect(response.status).toBe(403);
      expect(seen.paths).toEqual([]);
    },
  );

  test.each(["/Profile", "/PROFILE/", "/Admin/users"])(
    "the kit's page %s, which the client router matches in any case, is not answered by an app route",
    async (path) => {
      await get(environment("admins"), path, "text/html");
      expect(seen.paths).toEqual([]);
    },
  );
});
