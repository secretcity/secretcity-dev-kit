import { describe, expect, test } from "vite-plus/test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { parseGroupsClaim, verifyAccessJwt, type AccessPersonPrincipal } from "./access.ts";
import {
  appRoleRefusalResponse,
  authorizeAppRole,
  composeAppRoleDependencies,
  createAccessGroupLookup,
  decideAppRole,
  defineAppRoles,
  parseAccessIdentityGroups,
  parseAppRolePolicy,
  parseLocalUserGroups,
  readAppRolePolicy,
  serializeAppRolePolicy,
  type AccessGroupLookup,
  type AppAdmission,
  type AppAdmissionInput,
} from "./app-roles.ts";

const GROUP_APP = defineAppRoles({ adminGroups: ["admins"], memberGroups: ["members"] });
const BY_EMAIL = defineAppRoles({
  adminEmails: ["Admin@example.com"],
  memberEmails: ["member@example.com"],
  adminGroups: ["admins"],
});

const person = (overrides: Partial<AccessPersonPrincipal> = {}): AccessPersonPrincipal => ({
  kind: "person",
  subject: "sub-1",
  email: "person@example.com",
  displayName: "Pat Example",
  local: false,
  ...overrides,
});

/** A lookup that records its calls and answers from a fixed table. */
function recordingLookup(answer: Awaited<ReturnType<AccessGroupLookup["groupsFor"]>>) {
  const calls: unknown[] = [];
  const lookup: AccessGroupLookup = {
    groupsFor(input) {
      calls.push(input);
      return Promise.resolve(answer);
    },
  };
  return { calls, lookup };
}

const withToken = (token = "app-token") =>
  new Request("https://app.example/api/app/me", { headers: { "cf-access-jwt-assertion": token } });

describe("the role policy", () => {
  test("is normalised: duplicate groups dropped, addresses lower-cased", () => {
    expect(
      parseAppRolePolicy({
        adminGroups: ["admins", "admins", "finance-admins"],
        memberGroups: ["members"],
      }),
    ).toEqual({
      adminEmails: [],
      memberEmails: [],
      adminGroups: ["admins", "finance-admins"],
      memberGroups: ["members"],
    });
    expect(BY_EMAIL.adminEmails).toEqual(["admin@example.com"]);
  });

  test.each([
    ["not an object", "admins"],
    [
      "an address in both lists",
      { adminEmails: ["a@example.com"], memberEmails: ["A@example.com"] },
    ],
    ["a malformed admin address", { adminEmails: ["nobody"] }],
    ["a non-list of addresses", { adminEmails: "a@example.com" }],
    ["a group in both lists", { adminGroups: ["admins"], memberGroups: ["admins"] }],
    ["an empty group name", { adminGroups: [""] }],
    ["a wildcard", { adminGroups: ["*"] }],
    ["a non-string group", { adminGroups: [1] }],
  ])("is refused with %s", (_label, value) => {
    expect(parseAppRolePolicy(value)).toBeUndefined();
  });

  test("ignores unknown keys, such as a setting from an older release: never a way in", () => {
    expect(
      parseAppRolePolicy({
        adminGroups: ["admins"],
        extraRole: "member",
        extraEmails: ["someone@example.com"],
      }),
    ).toEqual({ adminEmails: [], memberEmails: [], adminGroups: ["admins"], memberGroups: [] });
    expect(decideAppRole(BY_EMAIL, { email: "someone@example.com", groups: [] })).toEqual({
      ok: false,
      error: "not-in-allowed-group",
    });
  });

  test("defineAppRoles throws at config time on a malformed policy", () => {
    expect(() => defineAppRoles({ adminEmails: ["not-an-address"] })).toThrow(/valid email/);
  });

  test("round-trips through the APP_ROLES binding", () => {
    expect(readAppRolePolicy({ APP_ROLES: serializeAppRolePolicy(BY_EMAIL) })).toEqual(BY_EMAIL);
  });

  test("a fresh copy with no admin at all is valid and admits nobody as admin", () => {
    const empty = parseAppRolePolicy({});
    expect(empty).toMatchObject({ adminEmails: [], adminGroups: [] });
    expect(decideAppRole(empty!, { email: "someone@example.com", groups: ["admins"] })).toEqual({
      ok: false,
      error: "not-in-allowed-group",
    });
  });

  test.each([undefined, "", "   ", "{not json", '{"adminGroups":"admins"}', "[]"])(
    "reads as absent from APP_ROLES %j, so everyone is refused",
    (value) => {
      expect(readAppRolePolicy(value === undefined ? {} : { APP_ROLES: value })).toBeUndefined();
    },
  );
});

describe("deciding a role from the verified address", () => {
  const BY_EMAIL = defineAppRoles({
    adminEmails: ["Owner@Example.com"],
    memberEmails: ["friend@example.com"],
  });

  test("an admin address makes an admin, compared lower-cased", () => {
    expect(decideAppRole(BY_EMAIL, { email: " OWNER@example.com ", groups: [] })).toEqual({
      ok: true,
      role: "admin",
      source: "email",
    });
  });

  test("a member address makes a member; anyone else is refused", () => {
    expect(decideAppRole(BY_EMAIL, { email: "friend@example.com", groups: [] })).toMatchObject({
      role: "member",
      source: "email",
    });
    expect(decideAppRole(BY_EMAIL, { email: "stranger@example.com", groups: [] })).toEqual({
      ok: false,
      error: "not-in-allowed-group",
    });
  });

  test("an address that only looks like a listed one is refused", () => {
    const kelvin = defineAppRoles({ adminEmails: ["kate@example.com"] });
    expect(decideAppRole(kelvin, { email: "\u212Aate@example.com", groups: [] }).ok).toBe(false);
    expect(decideAppRole(kelvin, { email: "\u00a0kate@example.com\u00a0", groups: [] }).ok).toBe(
      false,
    );
    expect(() => defineAppRoles({ adminEmails: ["\u212Aate@example.com"] })).toThrow();
    for (const email of ["owner@example.com.evil.test", "xowner@example.com", "owner@example"]) {
      expect(decideAppRole(BY_EMAIL, { email, groups: [] }).ok).toBe(false);
    }
  });

  test("an admin group still wins over a member address when the app uses groups", () => {
    const mixed = defineAppRoles({ memberEmails: ["friend@example.com"], adminGroups: ["admins"] });
    expect(decideAppRole(mixed, { email: "friend@example.com", groups: ["admins"] })).toMatchObject(
      {
        role: "admin",
        source: "group",
      },
    );
  });
});

describe("deciding a role from groups", () => {
  test("an admin group makes an admin, and wins over a member group", () => {
    expect(decideAppRole(GROUP_APP, { email: "a@x.test", groups: ["admins"] })).toEqual({
      ok: true,
      role: "admin",
      source: "group",
    });
    expect(
      decideAppRole(GROUP_APP, { email: "a@x.test", groups: ["members", "admins"] }),
    ).toMatchObject({ role: "admin" });
  });

  test("a member group makes a member", () => {
    expect(decideAppRole(GROUP_APP, { email: "a@x.test", groups: ["members"] })).toEqual({
      ok: true,
      role: "member",
      source: "group",
    });
  });

  test("extended-family is admitted only where the app opts in", () => {
    const identity = { email: "cousin@x.test", groups: ["guests"] };
    expect(decideAppRole(GROUP_APP, identity)).toEqual({
      ok: false,
      error: "not-in-allowed-group",
    });
    const optedIn = defineAppRoles({
      adminGroups: ["admins"],
      memberGroups: ["members", "guests"],
    });
    expect(decideAppRole(optedIn, identity)).toMatchObject({ ok: true, role: "member" });
  });

  test("an app's own groups map too", () => {
    const finance = defineAppRoles({
      adminGroups: ["admins", "finance-admins"],
      memberGroups: ["members", "finance-users"],
    });
    expect(decideAppRole(finance, { email: "a@x.test", groups: ["finance-admins"] })).toMatchObject(
      { role: "admin" },
    );
    expect(decideAppRole(finance, { email: "a@x.test", groups: ["finance-users"] })).toMatchObject({
      role: "member",
    });
  });

  test.each([
    ["no groups", []],
    ["an unrelated group", ["agents"]],
    ["a differently-cased group", ["Admins"]],
    ["a group named like a role", ["admin", "member"]],
  ])("refuses a person with %s: there is no default role", (_label, groups) => {
    expect(decideAppRole(GROUP_APP, { email: "person@example.com", groups })).toEqual({
      ok: false,
      error: "not-in-allowed-group",
    });
  });
});

describe("parsing groups claims", () => {
  test("accepts a list, a single name and { name } objects, trimmed and de-duplicated", () => {
    expect(parseGroupsClaim(["admins", " members ", "admins", ""])).toEqual(["admins", "members"]);
    expect(parseGroupsClaim("members")).toEqual(["members"]);
    expect(parseGroupsClaim([{ id: "1", name: "admins" }])).toEqual(["admins"]);
  });

  test.each([[{ groups: [] }], [42], [[1]], [[{ id: "no-name" }]], [null]])(
    "refuses %j",
    (value) => {
      expect(parseGroupsClaim(value)).toBeUndefined();
    },
  );

  test("get-identity groups come from custom, oidc_fields or groups; none is an empty list", () => {
    expect(
      parseAccessIdentityGroups({ email: "A@x.test", custom: { groups: ["admins"] } }),
    ).toEqual({ email: "a@x.test", groups: ["admins"] });
    expect(
      parseAccessIdentityGroups({ email: "a@x.test", oidc_fields: { groups: ["members"] } }),
    ).toEqual({ email: "a@x.test", groups: ["members"] });
    expect(
      parseAccessIdentityGroups({ email: "a@x.test", groups: [{ id: "g", name: "agents" }] }),
    ).toEqual({ email: "a@x.test", groups: ["agents"] });
    expect(parseAccessIdentityGroups({ email: "a@x.test", idp: { type: "google" } })).toEqual({
      email: "a@x.test",
      groups: [],
    });
  });

  test("a get-identity body without an address, or with malformed groups, is refused", () => {
    expect(parseAccessIdentityGroups({ groups: ["admins"] })).toBeUndefined();
    expect(parseAccessIdentityGroups({ email: "nope", groups: [] })).toBeUndefined();
    expect(parseAccessIdentityGroups({ email: "a@x.test", groups: [7] })).toBeUndefined();
    expect(parseAccessIdentityGroups("a@x.test")).toBeUndefined();
  });
});

describe("the get-identity lookup", () => {
  function fakeAccess(body: unknown, status = 200) {
    const requests: Request[] = [];
    return {
      requests,
      fetch: (request: Request) => {
        requests.push(request);
        return Promise.resolve(Response.json(body, { status }));
      },
    };
  }

  test("asks the team domain with the app token as the CF_Authorization cookie", async () => {
    const access = fakeAccess({
      email: "person@example.com",
      oidc_fields: { groups: ["admins"] },
    });
    const lookup = createAccessGroupLookup({
      teamDomain: "team.cloudflareaccess.com",
      fetch: access.fetch,
    });
    await expect(
      lookup.groupsFor({ token: "tok", identityNonce: "n1", email: "person@example.com" }),
    ).resolves.toEqual({ ok: true, groups: ["admins"] });
    expect(access.requests[0]?.url).toBe(
      "https://team.cloudflareaccess.com/cdn-cgi/access/get-identity",
    );
    expect(access.requests[0]?.headers.get("cookie")).toBe("CF_Authorization=tok");
  });

  test("reuses a result for the same identity nonce until it expires", async () => {
    let clock = 0;
    const access = fakeAccess({ email: "person@example.com", groups: ["members"] });
    const lookup = createAccessGroupLookup({
      teamDomain: "https://t.cloudflareaccess.com",
      fetch: access.fetch,
      now: () => clock,
      cacheMilliseconds: 1_000,
    });
    const input = { token: "tok", identityNonce: "n1", email: "person@example.com" };
    await lookup.groupsFor(input);
    await lookup.groupsFor(input);
    expect(access.requests).toHaveLength(1);
    clock = 1_001;
    await lookup.groupsFor(input);
    expect(access.requests).toHaveLength(2);
    await lookup.groupsFor({ ...input, identityNonce: "n2" });
    expect(access.requests).toHaveLength(3);
  });

  test("never caches without an identity nonce", async () => {
    const access = fakeAccess({ email: "person@example.com", groups: [] });
    const lookup = createAccessGroupLookup({
      teamDomain: "https://t.cloudflareaccess.com",
      fetch: access.fetch,
    });
    const input = { token: "tok", identityNonce: undefined, email: "person@example.com" };
    await lookup.groupsFor(input);
    await lookup.groupsFor(input);
    expect(access.requests).toHaveLength(2);
  });

  test("keeps the cache bounded", async () => {
    const access = fakeAccess({ email: "person@example.com", groups: [] });
    const lookup = createAccessGroupLookup({
      teamDomain: "https://t.cloudflareaccess.com",
      fetch: access.fetch,
    });
    for (let index = 0; index < 300; index += 1) {
      await lookup.groupsFor({
        token: "t",
        identityNonce: `n${index}`,
        email: "person@example.com",
      });
    }
    // The first nonce was evicted, the latest is still cached.
    await lookup.groupsFor({ token: "t", identityNonce: "n0", email: "person@example.com" });
    await lookup.groupsFor({ token: "t", identityNonce: "n299", email: "person@example.com" });
    expect(access.requests).toHaveLength(301);
  });

  test("refuses an identity whose address differs from the verified token's", async () => {
    const access = fakeAccess({ email: "someone-else@example.com", groups: ["admins"] });
    const lookup = createAccessGroupLookup({
      teamDomain: "https://t.cloudflareaccess.com",
      fetch: access.fetch,
    });
    await expect(
      lookup.groupsFor({ token: "t", identityNonce: "n", email: "person@example.com" }),
    ).resolves.toEqual({ ok: false, error: "identity-mismatch" });
  });

  test.each([
    ["an error status", () => Promise.resolve(Response.json({}, { status: 403 }))],
    ["a network failure", () => Promise.reject(new Error("down"))],
    ["a body that is not JSON", () => Promise.resolve(new Response("<html>"))],
    ["a body without an address", () => Promise.resolve(Response.json({ groups: ["admins"] }))],
  ])("fails closed on %s", async (_label, fetcher) => {
    const lookup = createAccessGroupLookup({
      teamDomain: "https://t.cloudflareaccess.com",
      fetch: fetcher,
    });
    await expect(
      lookup.groupsFor({ token: "t", identityNonce: "n", email: "person@example.com" }),
    ).resolves.toEqual({ ok: false, error: "identity-lookup-failed" });
  });

  test("fails closed without a usable team domain", async () => {
    const lookup = createAccessGroupLookup({
      teamDomain: "http://t.cloudflareaccess.com",
      fetch: () => Promise.reject(new Error("never called")),
    });
    await expect(
      lookup.groupsFor({ token: "t", identityNonce: "n", email: "person@example.com" }),
    ).resolves.toEqual({ ok: false, error: "identity-lookup-failed" });
  });
});

describe("authorizing a request", () => {
  const unusedLookup = recordingLookup({ ok: false, error: "identity-lookup-failed" });

  test("addresses decide the role; a token that carries groups needs no lookup", async () => {
    const byEmail = defineAppRoles({
      adminEmails: ["owner@example.com"],
      memberEmails: ["friend@example.com"],
    });
    const { calls, lookup } = recordingLookup({ ok: true, groups: ["admins"] });
    await expect(
      authorizeAppRole(withToken(), person({ email: "owner@example.com", groups: [] }), {
        policy: byEmail,
        groupLookup: lookup,
      }),
    ).resolves.toEqual({ ok: true, role: "admin", source: "email", groups: [] });
    await expect(
      authorizeAppRole(withToken(), person({ email: "friend@example.com", groups: [] }), {
        policy: byEmail,
        groupLookup: lookup,
      }),
    ).resolves.toEqual({ ok: true, role: "member", source: "email", groups: [] });
    await expect(
      authorizeAppRole(withToken(), person({ email: "stranger@example.com", groups: [] }), {
        policy: byEmail,
        groupLookup: lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "not-in-allowed-group" });
    expect(calls).toEqual([]);
  });

  test("a token without groups is looked up even for an admin address, and a failed lookup refuses", async () => {
    const byEmail = defineAppRoles({ adminEmails: ["owner@example.com"] });
    const found = recordingLookup({ ok: true, groups: ["kids"] });
    await expect(
      authorizeAppRole(withToken(), person({ email: "owner@example.com" }), {
        policy: byEmail,
        groupLookup: found.lookup,
      }),
    ).resolves.toEqual({ ok: true, role: "admin", source: "email", groups: ["kids"] });
    expect(found.calls).toHaveLength(1);
    const failed = recordingLookup({ ok: false, error: "identity-lookup-failed" });
    await expect(
      authorizeAppRole(withToken(), person({ email: "owner@example.com" }), {
        policy: byEmail,
        groupLookup: failed.lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "identity-lookup-failed" });
  });

  test("a failed group lookup refuses a listed member too (groups could add a refusal)", async () => {
    const mixed = defineAppRoles({ memberEmails: ["friend@example.com"], adminGroups: ["admins"] });
    const { lookup } = recordingLookup({ ok: false, error: "identity-lookup-failed" });
    await expect(
      authorizeAppRole(withToken(), person({ email: "friend@example.com" }), {
        policy: mixed,
        groupLookup: lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "identity-lookup-failed" });
  });

  test("a decision by address keeps the token's groups for a later admission check", async () => {
    const byEmail = defineAppRoles({
      adminEmails: ["owner@example.com"],
      memberEmails: ["friend@example.com"],
    });
    const { lookup } = recordingLookup({ ok: true, groups: [] });
    await expect(
      authorizeAppRole(withToken(), person({ email: "owner@example.com", groups: ["blocked"] }), {
        policy: byEmail,
        groupLookup: lookup,
      }),
    ).resolves.toMatchObject({ role: "admin", groups: ["blocked"] });
    await expect(
      authorizeAppRole(withToken(), person({ email: "friend@example.com", groups: ["blocked"] }), {
        policy: byEmail,
        groupLookup: lookup,
      }),
    ).resolves.toMatchObject({ role: "member", groups: ["blocked"] });
  });

  test("an identity mismatch or a failed lookup refuses even a listed member", async () => {
    const mixed = defineAppRoles({
      memberEmails: ["friend@example.com"],
      adminGroups: ["admins"],
    });
    const mismatch = recordingLookup({ ok: false, error: "identity-mismatch" });
    await expect(
      authorizeAppRole(withToken(), person({ email: "friend@example.com" }), {
        policy: mixed,
        groupLookup: mismatch.lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "identity-mismatch" });
    const failed = recordingLookup({ ok: false, error: "identity-lookup-failed" });
    await expect(
      authorizeAppRole(withToken(), person({ email: "friend@example.com" }), {
        policy: mixed,
        groupLookup: failed.lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "identity-lookup-failed" });
  });

  test("the local identity is an admin on a fresh copy with no admin and no groups", async () => {
    await expect(
      authorizeAppRole(withToken(), person({ local: true, email: "admin@example.test" }), {
        policy: defineAppRoles({}),
        groupLookup: unusedLookup.lookup,
      }),
    ).resolves.toEqual({ ok: true, role: "admin", source: "local", groups: [] });
  });

  test("a fresh copy with no admin refuses every real person", async () => {
    await expect(
      authorizeAppRole(withToken(), person({ groups: ["admins"] }), {
        policy: defineAppRoles({}),
        groupLookup: unusedLookup.lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "not-in-allowed-group" });
  });

  test("uses the token's groups without asking Access", async () => {
    const { calls, lookup } = recordingLookup({ ok: true, groups: ["admins"] });
    await expect(
      authorizeAppRole(withToken(), person({ groups: ["members"] }), {
        policy: GROUP_APP,
        groupLookup: lookup,
      }),
    ).resolves.toEqual({ ok: true, role: "member", source: "group", groups: ["members"] });
    expect(calls).toEqual([]);
  });

  test("an empty groups claim is no groups, not a reason to ask Access", async () => {
    const { calls, lookup } = recordingLookup({ ok: true, groups: ["admins"] });
    await expect(
      authorizeAppRole(withToken(), person({ groups: [] }), {
        policy: GROUP_APP,
        groupLookup: lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "not-in-allowed-group" });
    expect(calls).toEqual([]);
  });

  test("asks Access when the token carries no groups claim", async () => {
    const { calls, lookup } = recordingLookup({ ok: true, groups: ["admins"] });
    await expect(
      authorizeAppRole(withToken("tok"), person({ identityNonce: "n1" }), {
        policy: GROUP_APP,
        groupLookup: lookup,
      }),
    ).resolves.toEqual({ ok: true, role: "admin", source: "group", groups: ["admins"] });
    expect(calls).toEqual([{ token: "tok", identityNonce: "n1", email: "person@example.com" }]);
  });

  test("a failed lookup refuses the request", async () => {
    const { lookup } = recordingLookup({ ok: false, error: "identity-mismatch" });
    await expect(
      authorizeAppRole(withToken(), person(), { policy: GROUP_APP, groupLookup: lookup }),
    ).resolves.toEqual({ ok: false, error: "identity-mismatch" });
  });

  test("without the assertion header there is nothing to look up with", async () => {
    await expect(
      authorizeAppRole(new Request("https://app.example/"), person(), {
        policy: GROUP_APP,
        groupLookup: unusedLookup.lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "identity-lookup-failed" });
  });

  test("an app without a role policy refuses every person, even an admin", async () => {
    await expect(
      authorizeAppRole(withToken(), person({ groups: ["admins"] }), {
        policy: undefined,
        groupLookup: unusedLookup.lookup,
      }),
    ).resolves.toEqual({ ok: false, error: "app-roles-not-configured" });
  });

  test("the local identity takes the first admin group unless LOCAL_USER_GROUPS says otherwise", async () => {
    const local = person({ local: true, email: "admin@example.test" });
    await expect(
      authorizeAppRole(new Request("http://localhost/"), local, {
        policy: GROUP_APP,
        groupLookup: unusedLookup.lookup,
      }),
    ).resolves.toEqual({ ok: true, role: "admin", source: "local", groups: ["admins"] });
    await expect(
      authorizeAppRole(new Request("http://localhost/"), local, {
        policy: GROUP_APP,
        groupLookup: unusedLookup.lookup,
        localGroups: ["members"],
      }),
    ).resolves.toEqual({ ok: true, role: "member", source: "local", groups: ["members"] });
    await expect(
      authorizeAppRole(new Request("http://localhost/"), local, {
        policy: GROUP_APP,
        groupLookup: unusedLookup.lookup,
        localGroups: ["guests"],
      }),
    ).resolves.toEqual({ ok: false, error: "not-in-allowed-group" });
    expect(unusedLookup.calls).toEqual([]);
  });

  test("composes from the Worker environment", () => {
    const dependencies = composeAppRoleDependencies({
      APP_ROLES: serializeAppRolePolicy(GROUP_APP),
      ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.com",
      LOCAL_USER_GROUPS: " members , ",
    });
    expect(dependencies.policy).toEqual(GROUP_APP);
    expect(dependencies.localGroups).toEqual(["members"]);
    expect(composeAppRoleDependencies({}).policy).toBeUndefined();
    expect(parseLocalUserGroups(undefined)).toEqual([]);
  });
});

describe("admission after the role (the per-app switch seam)", () => {
  const member = person({ groups: ["members"] });
  const policyAndLookup = {
    policy: GROUP_APP,
    groupLookup: recordingLookup({ ok: false, error: "identity-lookup-failed" }).lookup,
  };

  test("without an admission check, a role admits", async () => {
    await expect(authorizeAppRole(withToken(), member, policyAndLookup)).resolves.toEqual({
      ok: true,
      role: "member",
      source: "group",
      groups: ["members"],
    });
  });

  test("admission sees the role, source and groups, and can refuse", async () => {
    const seen: AppAdmissionInput[] = [];
    const admission: AppAdmission = {
      admit(input) {
        seen.push(input);
        return Promise.resolve({ ok: false, error: "admission-refused" });
      },
    };
    await expect(
      authorizeAppRole(withToken(), member, { ...policyAndLookup, admission }),
    ).resolves.toEqual({ ok: false, error: "admission-refused" });
    expect(seen).toEqual([
      { principal: member, role: "member", source: "group", groups: ["members"] },
    ]);
  });

  test("admission can only narrow: it never runs for someone the groups refused", async () => {
    let calls = 0;
    const admitEveryone: AppAdmission = {
      admit() {
        calls += 1;
        return Promise.resolve({ ok: true });
      },
    };
    await expect(
      authorizeAppRole(withToken(), person({ groups: ["agents"] }), {
        ...policyAndLookup,
        admission: admitEveryone,
      }),
    ).resolves.toEqual({ ok: false, error: "not-in-allowed-group" });
    expect(calls).toBe(0);
    await expect(
      authorizeAppRole(withToken(), member, { ...policyAndLookup, admission: admitEveryone }),
    ).resolves.toEqual({ ok: true, role: "member", source: "group", groups: ["members"] });
  });

  test("an admission check that throws refuses the request", async () => {
    const broken: AppAdmission = {
      admit: () => Promise.reject(new Error("admission source down")),
    };
    await expect(
      authorizeAppRole(withToken(), member, { ...policyAndLookup, admission: broken }),
    ).resolves.toEqual({ ok: false, error: "admission-unavailable" });
  });

  test("the Preview agent and the local identity go through admission too", async () => {
    const sources: string[] = [];
    const admission: AppAdmission = {
      admit(input) {
        sources.push(input.source);
        return Promise.resolve({ ok: true });
      },
    };
    await authorizeAppRole(withToken(), person({ previewAgent: { role: "admin" } }), {
      ...policyAndLookup,
      admission,
    });
    await authorizeAppRole(new Request("http://localhost/"), person({ local: true }), {
      ...policyAndLookup,
      admission,
    });
    expect(sources).toEqual(["preview-agent", "local"]);
  });

  test("composeAppRoleDependencies carries an admission check through", () => {
    const admission: AppAdmission = { admit: () => Promise.resolve({ ok: true }) };
    expect(composeAppRoleDependencies({}, { admission }).admission).toBe(admission);
    expect(composeAppRoleDependencies({}).admission).toBeUndefined();
  });
});

describe("refusing a person", () => {
  test("a browser gets a page that names no groups; an API caller gets JSON", async () => {
    const page = appRoleRefusalResponse(
      new Request("https://ops.example/admin", { headers: { accept: "text/html" } }),
      "not-in-allowed-group",
      "ops <centre>",
    );
    expect(page.status).toBe(403);
    expect(page.headers.get("content-type")).toContain("text/html");
    const html = await page.text();
    expect(html).toContain("Not on the list");
    expect(html).toContain("ops &#60;centre&#62;");
    expect(html).toContain("Ask an administrator to add you.");
    expect(html).not.toContain("admins");

    const json = appRoleRefusalResponse(
      new Request("https://ops.example/api/app/me"),
      "not-in-allowed-group",
      "ops",
    );
    expect(json.status).toBe(403);
    await expect(json.json()).resolves.toEqual({ error: "not-in-allowed-group" });
    expect(json.headers.get("cache-control")).toBe("no-store");
  });

  test.each([
    ["app-roles-not-configured", 503],
    ["identity-lookup-failed", 503],
    ["identity-mismatch", 403],
    ["not-in-allowed-group", 403],
    ["admission-refused", 403],
    ["admission-unavailable", 503],
  ] as const)("%s is HTTP %i", (error, status) => {
    expect(appRoleRefusalResponse(new Request("https://x.example/"), error, "x").status).toBe(
      status,
    );
  });
});

test("a person the app is not enabled for gets a page that says so", async () => {
  const page = appRoleRefusalResponse(
    new Request("https://x.example/", { headers: { accept: "text/html" } }),
    "admission-refused",
    "Finance",
  );
  expect(page.status).toBe(403);
  expect(await page.text()).toContain("Turned off for you");
});

describe("groups in the Access token", () => {
  async function signed(claims: Record<string, unknown>) {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = await exportJWK(publicKey);
    const jwks = createLocalJWKSet({ keys: [{ ...jwk, kid: "k", alg: "RS256", use: "sig" }] });
    const token = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "k" })
      .setIssuer("https://t.cloudflareaccess.com")
      .setAudience("aud")
      .setSubject("sub-1")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(privateKey);
    return verifyAccessJwt(token, jwks, "https://t.cloudflareaccess.com", "aud");
  }

  test("custom.groups and identity_nonce reach the principal", async () => {
    await expect(
      signed({
        email: "person@example.com",
        identity_nonce: "nonce-1",
        custom: { groups: ["members", "admins"] },
      }),
    ).resolves.toEqual({
      ok: true,
      principal: expect.objectContaining({
        groups: ["members", "admins"],
        identityNonce: "nonce-1",
      }),
    });
  });

  test("a token without custom groups, or with malformed ones, carries no groups", async () => {
    for (const claims of [
      { email: "person@example.com" },
      { email: "person@example.com", custom: {} },
      { email: "person@example.com", custom: { groups: [1, 2] } },
      { email: "person@example.com", custom: "admins" },
    ]) {
      const result = await signed(claims);
      expect(result.ok && result.principal.groups).toBeUndefined();
    }
  });

  test("groups never come from a top-level claim the IdP did not put under custom", async () => {
    const result = await signed({ email: "person@example.com", groups: ["admins"] });
    expect(result.ok && result.principal.groups).toBeUndefined();
  });
});
