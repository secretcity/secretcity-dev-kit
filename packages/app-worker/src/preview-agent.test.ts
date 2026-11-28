/// <reference types="node" />

import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { authenticateAccessRequest } from "./access.ts";
import { syncAppUser } from "./directory.ts";
import { authorizeAppRole, createAccessGroupLookup } from "./app-roles.ts";
import {
  mapServiceTokenToPreviewAgent,
  PREVIEW_AGENT_EMAIL,
  readPreviewAgentConfiguration,
} from "./preview-agent.ts";
import { createSqliteD1Database } from "./sqlite-d1-test-database.ts";

const CLIENT_ID = "preview-verifier-client.access";
const SERVICE_PRINCIPAL = { kind: "service", subject: CLIENT_ID, commonName: CLIENT_ID } as const;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the Preview agent mapping", () => {
  test("is off outside a Preview and without a client id, whatever else is set", () => {
    const previewVars = { PREVIEW_AGENT_CLIENT_ID: CLIENT_ID, PREVIEW_AGENT_ROLE: "admin" };
    expect(
      readPreviewAgentConfiguration({ ...previewVars, APP_ENV: "production" }),
    ).toBeUndefined();
    expect(readPreviewAgentConfiguration({ ...previewVars, APP_ENV: "local" })).toBeUndefined();
    expect(readPreviewAgentConfiguration(previewVars)).toBeUndefined();
    expect(readPreviewAgentConfiguration({ APP_ENV: "preview" })).toBeUndefined();
    expect(
      readPreviewAgentConfiguration({ APP_ENV: "preview", PREVIEW_AGENT_CLIENT_ID: "  " }),
    ).toBeUndefined();
  });

  test("gives the member role unless the variable says admin", () => {
    const base = { APP_ENV: "preview", PREVIEW_AGENT_CLIENT_ID: CLIENT_ID };
    expect(readPreviewAgentConfiguration(base)?.role).toBe("member");
    expect(readPreviewAgentConfiguration({ ...base, PREVIEW_AGENT_ROLE: "owner" })?.role).toBe(
      "member",
    );
    expect(readPreviewAgentConfiguration({ ...base, PREVIEW_AGENT_ROLE: "admin" })?.role).toBe(
      "admin",
    );
  });

  test("maps only the configured token to the seeded agent person", () => {
    const env = { APP_ENV: "preview", PREVIEW_AGENT_CLIENT_ID: CLIENT_ID };
    expect(mapServiceTokenToPreviewAgent(SERVICE_PRINCIPAL, env)).toEqual({
      kind: "person",
      subject: `preview-agent:${CLIENT_ID}`,
      email: PREVIEW_AGENT_EMAIL,
      displayName: "Preview agent",
      local: false,
      previewAgent: { role: "member" },
    });
    expect(
      mapServiceTokenToPreviewAgent({ ...SERVICE_PRINCIPAL, commonName: "other.access" }, env),
    ).toBeUndefined();
    expect(
      mapServiceTokenToPreviewAgent(SERVICE_PRINCIPAL, { ...env, APP_ENV: "production" }),
    ).toBeUndefined();
  });
});

const ACCESS_AUDIENCE = "preview-agent-test-audience";
let teamCounter = 0;

/** Signs a service token JWT and stubs the Access certs endpoint so the Worker path verifies it. */
async function accessEnvironment(extra: Record<string, string>) {
  teamCounter += 1;
  const teamDomain = `https://team-${teamCounter}.cloudflareaccess.com`;
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ keys: [jwk] })),
  );
  const token = await new SignJWT({ common_name: CLIENT_ID, type: "app" })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(teamDomain)
    .setAudience(ACCESS_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
  return {
    env: {
      ACCESS_TEAM_DOMAIN: teamDomain,
      ACCESS_AUD: ACCESS_AUDIENCE,
      PREVIEW_AGENT_CLIENT_ID: CLIENT_ID,
      ...extra,
    },
    request: new Request("https://pr-1-app.workers.dev/", {
      headers: { "cf-access-jwt-assertion": token },
    }),
  };
}

describe("authenticateAccessRequest with previewAgent", () => {
  test("signs the configured service token in as the agent in a Preview", async () => {
    const { env, request } = await accessEnvironment({
      APP_ENV: "preview",
      PREVIEW_AGENT_ROLE: "admin",
    });
    await expect(authenticateAccessRequest(request, env, { previewAgent: true })).resolves.toEqual({
      ok: true,
      principal: expect.objectContaining({
        kind: "person",
        email: PREVIEW_AGENT_EMAIL,
        previewAgent: { role: "admin" },
      }),
    });
  });

  test("refuses the token in production even when the variables and the option are set", async () => {
    const { env, request } = await accessEnvironment({
      APP_ENV: "production",
      PREVIEW_AGENT_ROLE: "admin",
    });
    await expect(authenticateAccessRequest(request, env, { previewAgent: true })).resolves.toEqual({
      ok: false,
      error: "access-identity-invalid",
    });
  });

  test("refuses the token in a Preview unless the app opts in", async () => {
    const { env, request } = await accessEnvironment({ APP_ENV: "preview" });
    await expect(authenticateAccessRequest(request, env)).resolves.toEqual({
      ok: false,
      error: "access-identity-invalid",
    });
  });

  test("refuses a service token whose client id is not the configured one", async () => {
    const { env, request } = await accessEnvironment({
      APP_ENV: "preview",
      PREVIEW_AGENT_CLIENT_ID: "someone-else.access",
    });
    await expect(authenticateAccessRequest(request, env, { previewAgent: true })).resolves.toEqual({
      ok: false,
      error: "access-identity-invalid",
    });
  });
});

describe("the Preview agent in the directory", () => {
  const agent = (role: "admin" | "member") =>
    mapServiceTokenToPreviewAgent(SERVICE_PRINCIPAL, {
      APP_ENV: "preview",
      PREVIEW_AGENT_CLIENT_ID: CLIENT_ID,
      PREVIEW_AGENT_ROLE: role,
    });

  const noLookup = createAccessGroupLookup({
    teamDomain: "https://test.cloudflareaccess.com",
    fetch: () => Promise.reject(new Error("the Preview agent never looks groups up")),
  });

  async function syncAgent(database: D1Database, key: string, role: "admin" | "member") {
    const principal = agent(role);
    if (!principal) throw new Error("Expected the Preview agent principal.");
    // The agent keeps its configured role even when the app has no role policy at all.
    const decided = await authorizeAppRole(new Request("https://pr.example/"), principal, {
      policy: undefined,
      groupLookup: noLookup,
    });
    if (!decided.ok) throw new Error(decided.error);
    expect(decided.source).toBe("preview-agent");
    return syncAppUser(database, key, principal, decided.role);
  }

  test("is seeded on first use with the configured role, and a person gets only their groups' role", async () => {
    const database = createSqliteD1Database();
    const seeded = await syncAgent(database, "pr-1.example", "member");
    expect(seeded).toEqual({
      ok: true,
      value: expect.objectContaining({ email: PREVIEW_AGENT_EMAIL, role: "member" }),
    });
    const person = await syncAppUser(
      database,
      "pr-1.example",
      {
        subject: "person-1",
        email: "person@example.test",
        displayName: "Pat Example",
        local: false,
      },
      "member",
    );
    expect(person).toEqual({ ok: true, value: expect.objectContaining({ role: "member" }) });
  });

  test("follows the role the Preview sets on later requests and stays one user", async () => {
    const database = createSqliteD1Database();
    await syncAgent(database, "pr-2.example", "member");
    const promoted = await syncAgent(database, "pr-2.example", "admin");
    expect(promoted).toEqual({ ok: true, value: expect.objectContaining({ role: "admin" }) });
    const count = await database
      .prepare("SELECT COUNT(*) AS total FROM app_users WHERE deployment_key = ?")
      .bind("pr-2.example")
      .first<{ total: number }>();
    expect(count?.total).toBe(1);
  });
});
