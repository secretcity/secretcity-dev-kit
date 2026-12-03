// Adversarial review probes for the app route hook (pull request 7): what an app route in
// worker/app/routes.ts can reach. A failing test is a finding in the review's verification report.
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

const environment = (overrides: Partial<AppWorkerEnvironment> = {}): AppWorkerEnvironment => ({
  APP_ENV: "local",
  ACCESS_AUD: "",
  ACCESS_TEAM_DOMAIN: "",
  LOCAL_USER_EMAIL: "person@example.test",
  LOCAL_USER_GROUPS: "",
  APP_ROLES: JSON.stringify({ adminGroups: ["admins"], memberGroups: ["members"] }),
  DB: createSqliteD1Database(),
  ASSETS: {
    fetch: async () => new Response("static asset"),
    connect() {
      throw new Error("unexpected");
    },
  },
  ...overrides,
});
const get = (env: AppWorkerEnvironment, path: string, accept = "application/json") =>
  appWorker.fetch(new Request(`https://app.example${path}`, { headers: { accept } }), env);

describe("review probes: the app route hook", () => {
  beforeEach(() => {
    seen.paths.length = 0;
  });

  test("a person on no access list never reaches an app route", async () => {
    const response = await get(environment({ LOCAL_USER_GROUPS: "agents" }), "/api/things");
    expect(response.status).toBe(403);
    expect(seen.paths).toEqual([]);
  });

  test("a member's request under /api/admin/ is refused before any app route", async () => {
    const response = await get(environment({ LOCAL_USER_GROUPS: "members" }), "/api/admin/report");
    expect(response.status).toBe(403);
    expect(seen.paths).toEqual([]);
  });

  test("the kit's own pages are not answered by an app route", async () => {
    const env = environment({ LOCAL_USER_GROUPS: "admins" });
    for (const page of ["/profile", "/admin/users"]) {
      const response = await get(env, page, "text/html");
      expect(await response.text()).toBe("static asset");
    }
    expect(seen.paths).toEqual([]);
  });
});
