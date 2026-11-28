import { describe, expect, test } from "vite-plus/test";
import {
  deploymentRecordFrom,
  ensureOneTimePin,
  listAllPages,
  warpBypassProblem,
  oneTimePinFrom,
  exportKey,
  parseCapturedJson,
  parseDotEnv,
  resolveCredentials,
  teamDomainFrom,
  withAccessSetting,
  workerTagFrom,
} from "./deploy-steps.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const TOKEN = "t".repeat(40);

describe(".env and credentials", () => {
  test("parses names, quotes, export and comments without evaluating anything", () => {
    expect(
      parseDotEnv(
        [
          "# comment",
          "export A=1",
          'B="two words"',
          "C='$(whoami)'",
          "D=x # note",
          "not a line",
        ].join("\n"),
      ),
    ).toEqual({ A: "1", B: "two words", C: "$(whoami)", D: "x" });
  });

  test("the environment wins over .env, and problems name variables, never values", () => {
    const { values, problems } = resolveCredentials(
      { CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
      { CLOUDFLARE_ACCOUNT_ID: "f".repeat(32), CLOUDFLARE_API_TOKEN: TOKEN },
    );
    expect(values).toEqual({ CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT });
    expect(problems).toEqual([]);
    const bad = resolveCredentials({ CLOUDFLARE_API_TOKEN: "secret-ish" }, {});
    expect(bad.problems.join(" ")).not.toContain("secret-ish");
    expect(bad.problems).toEqual([
      "CLOUDFLARE_ACCOUNT_ID is not set",
      "CLOUDFLARE_API_TOKEN is too short to be an API token",
    ]);
  });
});

describe("reading the account and the stack", () => {
  test("finds the Worker's immutable id by script name", () => {
    const tag = "a".repeat(32);
    expect(
      workerTagFrom(
        [
          { id: "other", tag: "b".repeat(32) },
          { id: "app", tag },
        ],
        "app",
      ),
    ).toBe(tag);
    expect(workerTagFrom([{ id: "app", tag: "not-a-tag" }], "app")).toBeUndefined();
    expect(workerTagFrom(undefined, "app")).toBeUndefined();
  });

  test("builds the deployment record from the stack outputs and refuses an incomplete one", () => {
    const outputs = {
      productionDatabaseId: "11111111-1111-4111-8111-111111111111",
      previewDatabaseId: "22222222-2222-4222-8222-222222222222",
      accessAudience: "c".repeat(64),
      serviceId: "app",
    };
    expect(deploymentRecordFrom(outputs)).toEqual({
      productionDatabaseId: outputs.productionDatabaseId,
      previewDatabaseId: outputs.previewDatabaseId,
      accessAudience: outputs.accessAudience,
    });
    expect(deploymentRecordFrom({ ...outputs, accessAudience: "" }).accessAudience).toBe("");
    expect(() => deploymentRecordFrom({})).toThrow(/database ids/);
    expect(() => deploymentRecordFrom({ ...outputs, accessAudience: "x" })).toThrow(/AUD/);
  });

  test("names a state export by stack, stage and UTC time", () => {
    expect(exportKey("app", new Date("2026-11-28T09:30:05.123Z"))).toBe(
      "state/app/prod/2026-11-28T09-30-05Z.json",
    );
  });

  test("accepts only a Zero Trust team domain from the organisation", () => {
    expect(teamDomainFrom("My-Team.cloudflareaccess.com")).toBe(
      "https://my-team.cloudflareaccess.com",
    );
    expect(teamDomainFrom("evil.example.com")).toBeUndefined();
    expect(teamDomainFrom("team.cloudflareaccess.com.evil.test")).toBeUndefined();
    expect(teamDomainFrom(undefined)).toBeUndefined();
  });

  test("writes an access setting into service.yaml and keeps its comments", () => {
    const text = 'id: app\n# who may sign in\naccess:\n  teamDomain: ""\n  adminEmails: []\n';
    const updated = withAccessSetting(text, "adminEmails", ["me@example.com"]);
    expect(updated).toContain("# who may sign in");
    expect(updated).toMatch(/adminEmails:\n\s+- me@example.com/);
  });
});

describe("captured alchemy output", () => {
  const logs = [
    "[15:39:04.749] WARN: alchemy 2.0.0-beta.87 is available (you're on 2.0.0-beta.85). Run `pnpm add alchemy@2.0.0-beta.87` to upgrade.",
    "[15:39:05.012] INFO: Cloudflare: using environment variables (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN).",
  ];
  const outputs = {
    serviceId: "secretcity-dev-kit",
    productionDatabaseId: "11111111-2222-4333-8444-555555555555",
    previewDatabaseId: "66666666-7777-4888-8999-aaaaaaaaaaaa",
    accessAudience: "",
  };

  test("skips the two log lines alchemy prints before the JSON", () => {
    const raw = [...logs, JSON.stringify(outputs, null, 2), ""].join("\n");
    expect(() => JSON.parse(raw)).toThrow();
    expect(parseCapturedJson(raw)).toEqual(outputs);
  });

  test("skips a log line after the JSON too, and reads a JSON array", () => {
    const raw = [JSON.stringify([1, 2], null, 2), logs[1]].join("\n");
    expect(parseCapturedJson(raw)).toEqual([1, 2]);
  });

  test("an empty state reads as an empty object; no JSON reads as undefined", () => {
    expect(parseCapturedJson([...logs, "{}"].join("\n"))).toEqual({});
    expect(parseCapturedJson(logs.join("\n"))).toBeUndefined();
    expect(parseCapturedJson("")).toBeUndefined();
    expect(parseCapturedJson(undefined)).toBeUndefined();
  });

  test("the parsed outputs give the deployment record", () => {
    const raw = [...logs, JSON.stringify(outputs, null, 2)].join("\n");
    expect(deploymentRecordFrom(parseCapturedJson(raw))).toEqual({
      productionDatabaseId: outputs.productionDatabaseId,
      previewDatabaseId: outputs.previewDatabaseId,
      accessAudience: "",
    });
  });
});

describe("the One-time PIN login method", () => {
  const PIN = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const others = [
    { id: "11111111-1111-4111-8111-111111111111", type: "oidc", name: "Old IdP" },
    { id: "22222222-2222-4222-8222-222222222222", type: "github", name: "GitHub" },
  ];
  const listing = (result) => async () => ({ ok: true, status: 200, body: { result } });
  const never = async () => {
    throw new Error("must not be called");
  };

  test("finds it among other identity providers and touches nothing", async () => {
    expect(oneTimePinFrom([...others, { id: PIN, type: "onetimepin", name: "" }])).toBe(PIN);
    const result = await ensureOneTimePin({
      list: listing([...others, { id: PIN, type: "onetimepin", name: "One-time PIN" }]),
      create: never,
      confirm: never,
    });
    expect(result).toEqual({ id: PIN, created: false });
  });

  test("missing in a plan: reported, never created or asked", async () => {
    expect(oneTimePinFrom(others)).toBeUndefined();
    const result = await ensureOneTimePin({ list: listing(others), create: never });
    expect(result).toEqual({ id: undefined, missing: true });
  });

  test("missing in a deploy, answer yes: creates only a onetimepin method", async () => {
    const created = [];
    const result = await ensureOneTimePin({
      list: listing(others),
      confirm: async () => true,
      create: async (body) => {
        created.push(body);
        return { ok: true, status: 200, body: { result: { id: PIN, type: "onetimepin" } } };
      },
    });
    expect(result).toEqual({ id: PIN, created: true });
    expect(created).toEqual([{ name: "One-time PIN", type: "onetimepin", config: {} }]);
  });

  test("missing in a deploy, answer no: stops and creates nothing", async () => {
    const result = await ensureOneTimePin({
      list: listing(others),
      confirm: async () => false,
      create: never,
    });
    expect(result.problem).toMatch(/nothing changed/);
  });

  test("a refused create or listing stops with the way forward", async () => {
    const refused = await ensureOneTimePin({
      list: listing([]),
      confirm: async () => true,
      create: async () => ({ ok: false, status: 403, body: {} }),
    });
    expect(refused.problem).toMatch(/HTTP 403.*Login methods > Add new > One-time PIN/);
    const unreadable = await ensureOneTimePin({
      list: async () => ({ ok: false, status: 403, body: {} }),
      create: never,
      confirm: never,
    });
    expect(unreadable.problem).toMatch(/HTTP 403/);
  });
});

describe("review fixes for the sign-in path", () => {
  const PIN = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

  test("a create response without a well-formed onetimepin id stops", async () => {
    for (const result of [
      { id: 42, type: "onetimepin" },
      { id: "not-a-uuid", type: "onetimepin" },
      { id: PIN, type: "oidc" },
      undefined,
    ]) {
      const outcome = await ensureOneTimePin({
        list: async () => ({ ok: true, status: 200, body: { result: [] } }),
        confirm: async () => true,
        create: async () => ({ ok: true, status: 200, body: { result } }),
      });
      expect(outcome.problem).toMatch(/could not turn on/);
    }
  });

  test("the listing follows every page, so a method on page 2 is found", async () => {
    const pages = {
      1: [{ id: "11111111-1111-4111-8111-111111111111", type: "oidc" }],
      2: [{ id: PIN, type: "onetimepin" }],
    };
    const listing = await listAllPages(async (page) => ({
      ok: true,
      status: 200,
      body: { result: pages[page] ?? [], result_info: { page, total_pages: 2 } },
    }));
    const outcome = await ensureOneTimePin({
      list: async () => listing,
      create: async () => {
        throw new Error("must not create a second one");
      },
      confirm: async () => true,
    });
    expect(outcome).toEqual({ id: PIN, created: false });
  });

  test("an account that allows sign-in through WARP is refused", () => {
    expect(warpBypassProblem({ allow_authenticate_via_warp: true })).toMatch(/WARP/);
    expect(warpBypassProblem({ allow_authenticate_via_warp: false })).toBeUndefined();
    expect(warpBypassProblem({})).toBeUndefined();
  });
});

describe("a listing cut short is never complete", () => {
  const page = (result, info) => ({ ok: true, status: 200, body: { result, result_info: info } });
  test("page cap, empty page before the last, and a bad page count are all not ok", async () => {
    const capped = await listAllPages(
      async (n) => page([{ id: n }], { page: n, total_pages: 99 }),
      3,
    );
    expect(capped.ok).toBe(false);
    const gap = await listAllPages(async (n) =>
      page(n === 1 ? [{ id: 1 }] : [], { page: n, total_pages: 3 }),
    );
    expect(gap.ok).toBe(false);
    const nonsense = await listAllPages(async () =>
      page([{ id: 1 }], { page: 1, total_pages: "many" }),
    );
    expect(nonsense.ok).toBe(false);
  });
  test("one page with no page info, and two full pages, are complete", async () => {
    expect((await listAllPages(async () => page([{ id: 1 }], undefined))).ok).toBe(true);
    const two = await listAllPages(async (n) => page([{ id: n }], { page: n, total_pages: 2 }));
    expect(two).toEqual({ ok: true, status: 200, body: { result: [{ id: 1 }, { id: 2 }] } });
  });
});
