import { describe, expect, test } from "vite-plus/test";
import {
  deploymentRecordFrom,
  ensureOneTimePin,
  findLoginMethod,
  oneTimePinFrom,
  warpBypassProblem,
  listAllPages,
  readManifest,
  stateReadOutcome,
  stateStoreFrom,
  warpSignInNote,
  exportKey,
  parseCapturedJson,
  parseDotEnv,
  resolveCredentials,
  teamDomainFrom,
  withAccessSetting,
  workerTagFrom,
  appUrl,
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

describe("the app's own hostname", () => {
  test("service.yaml cloudflare.domain is the address people open; workers.dev otherwise", () => {
    const text = "id: app\ncloudflare:\n  domain: app.example.com\n";
    expect(readManifest(text).domain).toBe("app.example.com");
    expect(readManifest("id: app\n").domain).toBeUndefined();
    expect(appUrl("app", "team", "app.example.com")).toBe("https://app.example.com");
    expect(appUrl("app", "team", undefined)).toBe("https://app.team.workers.dev");
  });

  test("a value that is not a hostname is refused", () => {
    for (const domain of ["https://app.example.com", "app.example.com/x", "APP.example.com", 7]) {
      expect(() => readManifest(`id: app\ncloudflare:\n  domain: ${domain}\n`)).toThrow(
        /cloudflare\.domain/,
      );
    }
  });
});

describe("reading the state before a deploy", () => {
  test("a first deploy has no state: the path does not exist, or the document is empty", () => {
    expect(
      stateReadOutcome({ status: 1, stdout: "", stderr: "error: app/prod: path does not exist\n" }),
    ).toEqual({ empty: true });
    expect(stateReadOutcome({ status: 0, stdout: "{}", stderr: "" })).toEqual({ empty: true });
  });

  test("a read that failed for another reason is a problem, never an empty state", () => {
    const unreachable = stateReadOutcome({
      status: 1,
      stdout: "",
      stderr: "error: Could not determine whether Cloudflare State Store exists: Transport error",
    });
    expect(unreachable.problem).toMatch(/could not be read/);
    expect(stateReadOutcome({ status: null, stdout: "", stderr: "" }).problem).toBeDefined();
    expect(stateReadOutcome({ status: 0, stdout: "not json", stderr: "" }).problem).toMatch(
      /no JSON/,
    );
  });

  test("a read that worked gives the records", () => {
    const state = { resources: { a: 1 } };
    expect(stateReadOutcome({ status: 0, stdout: JSON.stringify(state), stderr: "" })).toEqual({
      state,
    });
  });
});

describe("the state store service.yaml selects", () => {
  test("defaults to the account's shared store on workers.dev", () => {
    const shared = { backend: "cloudflare", workerName: "alchemy-state-store" };
    expect(stateStoreFrom({})).toEqual(shared);
    expect(stateStoreFrom({ alchemy: {} })).toEqual(shared);
    expect(readManifest("id: app\n").stateStore).toEqual(shared);
  });

  test("takes the app's own store Worker and the hostname it is served on", () => {
    const text =
      "id: app\nalchemy:\n  stateStore:\n    workerName: app-state-store\n    domain: state.example.com\n";
    expect(readManifest(text).stateStore).toEqual({
      backend: "cloudflare",
      workerName: "app-state-store",
      domain: "state.example.com",
    });
    expect(stateStoreFrom({ alchemy: { stateStore: { domain: "state.example.com" } } })).toEqual({
      backend: "cloudflare",
      workerName: "alchemy-state-store",
      domain: "state.example.com",
    });
  });

  test("backend local is the state folder on this machine, with no store Worker", () => {
    expect(
      readManifest("id: app\nalchemy:\n  stateStore:\n    backend: local\n").stateStore,
    ).toEqual({ backend: "local" });
    const bad = (stateStore) => () => stateStoreFrom({ alchemy: { stateStore } });
    expect(bad({ backend: "local", domain: "state.example.com" })).toThrow(/takes no/);
    expect(bad({ backend: "s3" })).toThrow(/cloudflare or local/);
  });

  test("refuses a malformed name or hostname", () => {
    const bad = (stateStore) => () => stateStoreFrom({ alchemy: { stateStore } });
    expect(bad({ workerName: "Not A Name" })).toThrow(/workerName/);
    expect(bad({ domain: "https://state.example.com" })).toThrow(/domain/);
    expect(bad({ domain: "state.example.com/path" })).toThrow(/domain/);
    expect(bad("store")).toThrow(/mapping/);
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

describe("the account's existing login method", () => {
  const FEDERATED = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const providers = [
    { id: "11111111-1111-4111-8111-111111111111", type: "onetimepin", name: "One-time PIN" },
    { id: FEDERATED, type: "oidc", name: "Company SSO (Federated)" },
    { id: "22222222-2222-4222-8222-222222222222", type: "github", name: "GitHub" },
  ];
  const NAME = "company sso (federated)";
  const listing = (result) => async () => ({ ok: true, status: 200, body: { result } });
  const never = async () => {
    throw new Error("must not be called");
  };

  test("reads the name from service.yaml access.loginMethod", () => {
    expect(readManifest("id: app\naccess:\n  loginMethod: ' corporate-sso '\n").loginMethod).toBe(
      "corporate-sso",
    );
    expect(readManifest("id: app\naccess:\n  teamDomain: ''\n").loginMethod).toBe("");
    expect(readManifest("id: app\n").loginMethod).toBe("");
  });

  test("finds it by name, whatever the case, among other login methods", async () => {
    expect(await findLoginMethod({ list: listing(providers), name: NAME })).toEqual({
      id: FEDERATED,
      name: "Company SSO (Federated)",
      type: "oidc",
    });
  });

  test("it only reads: the lookup takes a listing and nothing that could create", async () => {
    expect(findLoginMethod.length).toBe(1);
    const outcome = await findLoginMethod({
      list: listing(providers),
      name: NAME,
      create: never,
      confirm: never,
    });
    expect(outcome.id).toBe(FEDERATED);
  });

  test("an empty or malformed name stops before the account is read", async () => {
    for (const name of ["", "   ", undefined]) {
      const outcome = await findLoginMethod({ list: never, name });
      expect(outcome.problem).toMatch(/access\.loginMethod is empty/);
    }
    const odd = await findLoginMethod({ list: never, name: "company\nsso" });
    expect(odd.problem).toMatch(/not a login method's name/);
  });

  test("a name the account does not hold stops, and never falls back to another method", async () => {
    const outcome = await findLoginMethod({ list: listing(providers), name: "okta" });
    expect(outcome.id).toBeUndefined();
    expect(outcome.problem).toMatch(/no login method named "okta".*never creates/);
  });

  test("two methods with the same name stop", async () => {
    const twice = [
      ...providers,
      { id: "33333333-3333-4333-8333-333333333333", name: NAME.toUpperCase() },
    ];
    const outcome = await findLoginMethod({ list: listing(twice), name: NAME });
    expect(outcome.problem).toMatch(/2 login methods named/);
  });

  test("an unreadable listing or a malformed id stops", async () => {
    const unreadable = await findLoginMethod({
      list: async () => ({ ok: false, status: 403, body: {} }),
      name: NAME,
    });
    expect(unreadable.problem).toMatch(/HTTP 403/);
    for (const id of [42, "not-a-uuid", undefined]) {
      const outcome = await findLoginMethod({
        list: listing([{ id, type: "oidc", name: NAME }]),
        name: NAME,
      });
      expect(outcome.problem).toMatch(/well-formed id/);
    }
  });

  test("the listing follows every page, so a method on page 2 is found", async () => {
    const pages = { 1: [providers[0]], 2: [providers[1]] };
    const all = await listAllPages(async (page) => ({
      ok: true,
      status: 200,
      body: { result: pages[page] ?? [], result_info: { page, total_pages: 2 } },
    }));
    const outcome = await findLoginMethod({ list: async () => all, name: NAME });
    expect(outcome.id).toBe(FEDERATED);
  });

  test("sign-in through WARP is noted, not refused", () => {
    expect(warpSignInNote({ allow_authenticate_via_warp: true })).toMatch(/^Note: .*WARP/);
    expect(warpSignInNote({ allow_authenticate_via_warp: false })).toBeUndefined();
    expect(warpSignInNote({})).toBeUndefined();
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

// The default sign-in, used when service.yaml access.loginMethod is empty.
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

test("with One-time PIN, an account that allows sign-in through WARP is refused", () => {
  expect(warpBypassProblem({ allow_authenticate_via_warp: true })).toMatch(/WARP/);
  expect(warpBypassProblem({ allow_authenticate_via_warp: false })).toBeUndefined();
  expect(warpBypassProblem({})).toBeUndefined();
});
