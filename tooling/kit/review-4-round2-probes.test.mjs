// Round 2 review probes for the state store gate (pull request 4). A failing test is a finding.
// No account, no network, no process.
import { describe, expect, test } from "vite-plus/test";
import { main as bootstrapMain } from "./state-bootstrap.mjs";
import { main as checkMain } from "./state-check.mjs";
import {
  CHECK_EXIT,
  STATE_STORE_VERSION_BINDING,
  alchemyInvocation,
  confirmStoreCurrent,
  makeReader,
} from "./state-store.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const OTHER_ACCOUNT = "fedcba9876543210fedcba9876543210";
const TOKEN = "t".repeat(40);
const env = { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, PATH: "/usr/bin" };
const STORE = { backend: "cloudflare", workerName: "alchemy-state-store" };

const json = (status, body) => new Response(JSON.stringify(body), { status });
const ok = (result) => ({ status: 200, ok: true, body: { success: true, result } });
const settings = (version) =>
  ok({ bindings: [{ name: STATE_STORE_VERSION_BINDING, text: String(version) }] });

/** A reader for a current store and a private bucket, recording every path it is asked for. */
function currentAccount() {
  const paths = [];
  return {
    paths,
    async get(path) {
      paths.push(path);
      if (path.includes("/workers/scripts/")) return settings(8);
      if (path.endsWith("/domains/managed")) return ok({ enabled: false });
      if (path.endsWith("/domains/custom")) return ok({ domains: [] });
      if (path.includes("/r2/buckets/")) return ok({});
      throw new Error(`unexpected read: ${path}`);
    },
  };
}
const realToken = () =>
  confirmStoreCurrent({
    reader: currentAccount(),
    accountId: ACCOUNT,
    stateStore: STORE,
    expectedVersion: 8,
  });

describe("probe: the entrypoint cannot be swapped by another spelling of --config", () => {
  // `alchemy plan`, `deploy` and `dev` take the entrypoint as a positional argument too
  // (alchemy/src/Cli/commands/flags.ts:177 `configPath`, used by deploy.ts:232 and :285 and dev.ts:53),
  // and Effect's lexer splits a clustered short option such as `-yc` into `-y` and `-c`
  // (effect/src/cli/internal/lexer.ts:70-84). Another entrypoint can name another state store,
  // which `deploy --yes` then creates.
  for (const kind of ["plan", "deploy", "dev"]) {
    test(`${kind} refuses a positional entrypoint`, () => {
      expect(() =>
        alchemyInvocation(kind, { env, args: ["other.run.ts"], storeState: "current" }),
      ).toThrow();
    });
  }
  for (const [kind, args] of [
    ["deploy", ["-yc", "other.run.ts"]],
    ["plan", ["-cc", "other.run.ts"]],
    ["read", ["-rc", "other.run.ts"]],
    ["dev", ["-xc=other.run.ts"]],
  ]) {
    test(`${kind} refuses the clustered short option ${args[0]}`, () => {
      expect(() => alchemyInvocation(kind, { env, args, storeState: "current" })).toThrow();
    });
  }
});

describe("probe: --yes only with a real token", () => {
  for (const args of [["--yes=true"], ["--yes="], ["-y=1"], ["--yes", "--yes"], ["x/prod", "-y"]]) {
    test(`plan refuses ${args.join(" ")} without a token`, () => {
      expect(() => alchemyInvocation("plan", { env, args })).toThrow(/refusing/);
    });
  }

  test("forged tokens are refused: a look-alike object, a frozen copy, a structured clone", async () => {
    const real = await realToken();
    const forged = [
      { checkedCurrent: true },
      Object.freeze({ checkedCurrent: true }),
      structuredClone(real),
      { ...real },
      Object.create(real),
      true,
      "current",
    ];
    for (const storeChecked of forged) {
      expect(() => alchemyInvocation("plan", { env, args: ["--yes"], storeChecked })).toThrow(
        /refusing/,
      );
    }
  });

  test("a missing, outdated or unreadable store issues no token", async () => {
    const answers = [
      { status: 404, ok: false, body: { success: false, errors: [{ code: 10007 }] } },
      settings(7),
      { status: 403, ok: false, body: { success: false, errors: [{ code: 10000 }] } },
    ];
    for (const answer of answers) {
      const reader = currentAccount();
      const get = reader.get;
      reader.get = async (path) => (path.includes("/workers/scripts/") ? answer : get(path));
      await expect(
        confirmStoreCurrent({ reader, accountId: ACCOUNT, stateStore: STORE, expectedVersion: 8 }),
      ).rejects.toThrow();
    }
  });

  test("the deploy kind's own --yes needs the token too, not the string 'current'", () => {
    // `alchemyInvocation("deploy", { storeState: "current" })` adds --yes (state-store.mjs, the
    // deploy case) with no token: any caller can type the string.
    expect(() => alchemyInvocation("deploy", { env, storeState: "current" })).toThrow();
  });

  test("a token is bound to the account it was issued for", async () => {
    const token = await realToken();
    expect(() =>
      alchemyInvocation("plan", {
        env: { ...env, CLOUDFLARE_ACCOUNT_ID: OTHER_ACCOUNT },
        args: ["--yes"],
        storeChecked: token,
      }),
    ).toThrow();
  });
});

describe("probe: the round 1 fixes hold", () => {
  test("a hung request ends in a rejection once the reader's time limit passes", async () => {
    const reader = makeReader({
      token: TOKEN,
      timeoutMs: 50,
      fetchImpl: (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener("abort", () => reject(init.signal.reason));
        }),
    });
    await expect(reader.get("/accounts/x/workers/scripts/y/settings")).rejects.toThrow();
  });

  const bucketAnswers = {
    "r2.dev on": { managed: { enabled: true }, custom: { domains: [] } },
    "a custom domain": {
      managed: { enabled: false },
      custom: { domains: [{ domain: "x.test", enabled: true }] },
    },
    "a disabled custom domain": {
      managed: { enabled: false },
      custom: { domains: [{ domain: "x.test", enabled: false }] },
    },
    "managed without enabled": { managed: {}, custom: { domains: [] } },
    "managed enabled as text": { managed: { enabled: "false" }, custom: { domains: [] } },
    "custom without domains": { managed: { enabled: false }, custom: {} },
  };
  const fetchFor =
    ({ managed, custom }, requests = []) =>
    async (url, init = {}) => {
      const path = String(url);
      requests.push({ path, method: init.method ?? "GET" });
      if (path.includes("/workers/scripts/")) {
        return json(200, {
          success: true,
          result: { bindings: [{ name: STATE_STORE_VERSION_BINDING, text: "8" }] },
        });
      }
      if (path.endsWith("/domains/managed")) return json(200, { success: true, result: managed });
      if (path.endsWith("/domains/custom")) return json(200, { success: true, result: custom });
      if (path.includes("/r2/buckets")) return json(200, { success: true, result: {} });
      throw new Error(`unexpected request: ${path}`);
    };

  for (const [name, answer] of Object.entries(bucketAnswers)) {
    test(`state:check exits 20 for a bucket with ${name}`, async () => {
      const lines = [];
      const code = await checkMain({
        env,
        fetchImpl: fetchFor(answer),
        readText: (path) => (path.endsWith("service.yaml") ? "id: demo-app\n" : undefined),
        expectedVersion: 8,
        out: (line) => lines.push(line),
        err: () => {},
        base: "/repo/",
      });
      expect(code).toBe(CHECK_EXIT.unknown);
    });

    test(`state:bootstrap changes nothing for a bucket with ${name}`, async () => {
      const requests = [];
      const runs = [];
      const code = await bootstrapMain({
        env,
        fetchImpl: fetchFor(answer, requests),
        readText: (path) => (path.endsWith("service.yaml") ? "id: demo-app\n" : undefined),
        expectedVersion: 8,
        isInteractive: true,
        ask: async () => "yes",
        runAlchemy: async (invocation) => {
          runs.push(invocation);
          return 0;
        },
        out: () => {},
        err: () => {},
        base: "/repo/",
      });
      expect(code).toBe(1);
      expect(requests.filter((request) => request.method !== "GET")).toEqual([]);
      expect(runs).toEqual([]);
    });
  }
});
