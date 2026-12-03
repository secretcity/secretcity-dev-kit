// What an app route in worker/app/routes.ts can reach: only a signed-in person with a role, never the
// kit's own pages, and never anything under /api/admin/ unless the person is an admin.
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

describe("the app route hook", () => {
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

  test.each(["/api/Admin/report", "/api/ADMIN/report", "/api/%61dmin/report"])(
    "a member's request to %s is refused before any app route",
    async (path) => {
      const response = await get(environment({ LOCAL_USER_GROUPS: "members" }), path);
      expect(response.status).toBe(403);
      expect(seen.paths).toEqual([]);
    },
  );

  test.each(["/Profile", "/PROFILE/", "/Admin/users", "/profile/x", "/%70rofile"])(
    "the kit's page %s, which the client router matches in any case, is not answered by an app route",
    async (path) => {
      const response = await get(environment({ LOCAL_USER_GROUPS: "admins" }), path, "text/html");
      expect(await response.text()).toBe("static asset");
      expect(seen.paths).toEqual([]);
    },
  );

  test.each(["/api/%2561dmin/x", "/api//admin/x", "/api/%zz"])(
    "the path %s is refused as a bad request",
    async (path) => {
      const response = await get(environment({ LOCAL_USER_GROUPS: "admins" }), path);
      expect(response.status).toBe(400);
      expect(seen.paths).toEqual([]);
    },
  );

  test("a dot segment, encoded or not, is resolved by the URL parser into the admin path, which the gate then refuses", async () => {
    for (const path of ["/api/x/%2e%2e/admin/x", "/api/x/../admin/x"]) {
      const response = await get(environment({ LOCAL_USER_GROUPS: "members" }), path);
      expect(response.status).toBe(403);
    }
    expect(seen.paths).toEqual([]);
  });

  test("an admin reaches an app route under /api/admin/, whatever its letter case", async () => {
    const response = await get(environment({ LOCAL_USER_GROUPS: "admins" }), "/api/Admin/report");
    expect(await response.text()).toBe("answered by an app route");
  });
});
