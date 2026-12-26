import { describe, expect, test } from "vite-plus/test";
import { createSqliteD1Database } from "@secretcity/app-worker/sqlite-d1-test-database";
import { ASSISTANT_ENABLED_IN_CODE } from "../src/assistant-setting.ts";
import appWorker from "./entry.ts";
import type { AppWorkerEnvironment } from "./types.ts";

const assetResponse = new Response("static asset", {
  headers: { "content-type": "text/plain" },
});

const testEnvironment: AppWorkerEnvironment = {
  APP_ENV: "local",
  ACCESS_AUD: "",
  ACCESS_TEAM_DOMAIN: "",
  LOCAL_USER_EMAIL: "admin@example.test",
  LOCAL_USER_GROUPS: "",
  APP_ROLES: "",
  ASSETS: {
    fetch: async () => assetResponse,
    connect() {
      throw new Error("Unexpected socket connection in the static asset test.");
    },
  },
};

test("the Worker health endpoint reports a healthy status", async () => {
  const response = await appWorker.fetch(
    new Request("https://app.example/api/health"),
    testEnvironment,
  );

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: "ok" });
});

test("the Worker serves non-API requests through the static asset binding", async () => {
  const response = await appWorker.fetch(new Request("https://app.example/"), testEnvironment);

  expect(await response.text()).toBe("static asset");
});

describe("roles come from the access lists (and optional groups)", () => {
  // Tests run as a development build, so the Worker signs in the local identity; its groups come
  // from LOCAL_USER_GROUPS. The Access token path is covered in @secretcity/app-worker.
  const roles = JSON.stringify({
    adminGroups: ["admins"],
    memberGroups: ["members"],
  });
  const withDatabase = (overrides: Partial<AppWorkerEnvironment> = {}): AppWorkerEnvironment => ({
    ...testEnvironment,
    DB: createSqliteD1Database(),
    APP_ROLES: roles,
    LOCAL_USER_GROUPS: "",
    ...overrides,
  });
  const get = (env: AppWorkerEnvironment, path: string, accept = "application/json") =>
    appWorker.fetch(new Request(`https://app.example${path}`, { headers: { accept } }), env);

  test("an admin group makes an admin, who sees the directory and its groups", async () => {
    const env = withDatabase({ LOCAL_USER_GROUPS: "admins" });
    const me = await get(env, "/api/app/me");
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ email: "admin@example.test", role: "admin" });

    const users = await get(env, "/api/admin/users");
    expect(users.status).toBe(200);
    expect(await users.json()).toEqual({
      users: [expect.objectContaining({ email: "admin@example.test", role: "admin" })],
      roles: {
        adminEmails: [],
        memberEmails: [],
        adminGroups: ["admins"],
        memberGroups: ["members"],
      },
    });
  });

  test("a member group makes a member, kept out of administration", async () => {
    const env = withDatabase({ LOCAL_USER_GROUPS: "members" });
    expect(await (await get(env, "/api/app/me")).json()).toMatchObject({ role: "member" });
    expect((await get(env, "/api/admin/users")).status).toBe(403);
    expect((await get(env, "/admin", "text/html")).status).toBe(403);
  });

  test("a role change applies on the next request", async () => {
    const env = withDatabase({ LOCAL_USER_GROUPS: "admins" });
    expect(await (await get(env, "/api/app/me")).json()).toMatchObject({ role: "admin" });
    const demoted = { ...env, LOCAL_USER_GROUPS: "members" };
    expect(await (await get(demoted, "/api/app/me")).json()).toMatchObject({ role: "member" });
    expect((await get(demoted, "/api/admin/users")).status).toBe(403);
  });

  const putAssistant = (env: AppWorkerEnvironment, body: unknown) =>
    appWorker.fetch(
      new Request("https://app.example/api/admin/assistant", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
      env,
    );

  test("an assistant lock wins over the admin switch, which is kept when unlocked", async () => {
    const env = withDatabase({ LOCAL_USER_GROUPS: "admins" });
    if (ASSISTANT_ENABLED_IN_CODE !== null) {
      const locked = { enabled: ASSISTANT_ENABLED_IN_CODE, source: "code" };
      expect(await (await get(env, "/api/app/assistant")).json()).toEqual(locked);
      const change = await putAssistant(env, { enabled: !ASSISTANT_ENABLED_IN_CODE });
      expect(change.status).toBe(409);
      expect(await change.json()).toEqual({ error: "assistant-set-in-code" });
      expect(await (await get(env, "/api/app/assistant")).json()).toEqual(locked);
      return;
    }
    expect(await (await get(env, "/api/app/assistant")).json()).toEqual({
      enabled: true,
      source: "default",
    });
    const off = await putAssistant(env, { enabled: false });
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ enabled: false, source: "admin" });
    expect(await (await get(env, "/api/app/assistant")).json()).toEqual({
      enabled: false,
      source: "admin",
    });
    expect((await putAssistant(env, { enabled: "no" })).status).toBe(400);
    expect((await putAssistant(env, { enabled: true, extra: 1 })).status).toBe(400);
  });

  test("only an admin can switch the assistant panel; a member can read it", async () => {
    const env = withDatabase({ LOCAL_USER_GROUPS: "members" });
    expect((await get(env, "/api/app/assistant")).status).toBe(200);
    expect((await putAssistant(env, { enabled: false })).status).toBe(403);
  });

  test("a person on no list is refused, with a page for a browser", async () => {
    const env = withDatabase({ LOCAL_USER_GROUPS: "agents" });
    const api = await get(env, "/api/app/me");
    expect(api.status).toBe(403);
    expect(await api.json()).toEqual({ error: "not-in-allowed-group" });
    const page = await get(env, "/admin", "text/html");
    expect(page.status).toBe(403);
    expect(await page.text()).toContain("Not on the list");
    // Nothing was recorded for them.
    const count = await env.DB?.prepare("SELECT COUNT(*) AS n FROM app_users").first<{
      n: number;
    }>();
    expect(count?.n).toBe(0);
  });

  test("an app without APP_ROLES refuses everyone", async () => {
    const env = withDatabase({ APP_ROLES: "" });
    const response = await get(env, "/api/app/me");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "app-roles-not-configured" });
  });

  test("the directory API no longer invites, re-roles or removes people", async () => {
    const env = withDatabase({ LOCAL_USER_GROUPS: "admins" });
    for (const method of ["POST", "PATCH", "DELETE"]) {
      const response = await appWorker.fetch(
        new Request("https://app.example/api/admin/users", {
          method,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: "new@example.test", displayName: "New", role: "admin" }),
        }),
        env,
      );
      expect(response.status).toBe(405);
      expect(response.headers.get("allow")).toBe("GET");
    }
  });
});
