// Round 3 review probes for the allowlist and the store token (pull request 4). A failing test is a
// finding. No account, no network, no process.
import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vite-plus/test";
import {
  STATE_STORE_VERSION_BINDING,
  STORE_TOKEN_MAX_AGE_MS,
  alchemyInvocation,
  confirmStoreCurrent,
} from "./state-store.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const OTHER_ACCOUNT = "fedcba9876543210fedcba9876543210";
const TOKEN = "t".repeat(40);
const env = { CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT, PATH: "/usr/bin" };
const STORE = { backend: "cloudflare", workerName: "alchemy-state-store" };

const ok = (result) => ({ status: 200, ok: true, body: { success: true, result } });
function currentAccount() {
  return {
    async get(path) {
      if (path.includes("/workers/scripts/")) {
        return ok({ bindings: [{ name: STATE_STORE_VERSION_BINDING, text: "8" }] });
      }
      if (path.endsWith("/domains/managed")) return ok({ enabled: false });
      if (path.endsWith("/domains/custom")) return ok({ domains: [] });
      if (path.includes("/r2/buckets/")) return ok({});
      throw new Error(`unexpected read: ${path}`);
    },
  };
}
const tokenFor = (options = {}) =>
  confirmStoreCurrent({
    reader: currentAccount(),
    accountId: ACCOUNT,
    stateStore: STORE,
    expectedVersion: 8,
    ...options,
  });
const deployWith = (storeChecked, options = {}) =>
  alchemyInvocation("deploy", { env, stateStore: STORE, storeChecked, ...options });

describe("probe: the allowlist lets nothing else through", () => {
  const refused = [
    ["--stage", "prod", "--stage", "pr-1"],
    ["--stage"],
    ["--stage", "--yes"],
    ["--stage", "pr-0"],
    ["--stage", "pr-01"],
    ["--stage", "PROD"],
    ["--stage", "prod\n"],
    ["--stage", " prod"],
    ["--stage=prod=x"],
    ["--stage=pr-1;rm"],
    ["--", "--yes"],
    ["--yes=true"],
    ["-y"],
    ["--Yes"],
    ["other.run.ts"],
    ["-yc", "other.run.ts"],
    ["--env-file=x"],
    [""],
  ];
  for (const args of refused) {
    test(`plan refuses ${JSON.stringify(args)}`, () => {
      expect(() => alchemyInvocation("plan", { env, args })).toThrow(/refusing/);
    });
  }

  test("caller arguments are never copied to the command line, only rebuilt", async () => {
    const sneaky = { toString: () => "--yes" };
    const token = await tokenFor();
    const invocation = alchemyInvocation("deploy", {
      env,
      stateStore: STORE,
      storeChecked: token,
      args: [sneaky],
    });
    for (const arg of invocation.args) expect(typeof arg).toBe("string");
    expect(invocation.args).toEqual(["exec", "alchemy", "deploy", "--stage", "prod", "--yes"]);
  });

  test("read builds its path and options from checked values only", () => {
    for (const statePath of [
      "x/prod --recursive",
      "../x/prod",
      "x/prod/output/..",
      "x/dev",
      "X/prod",
      "x/prod\n",
    ]) {
      expect(() => alchemyInvocation("read", { env, statePath }), statePath).toThrow(/refusing/);
    }
    for (const logLevel of ["error --yes", "trace", ""]) {
      expect(() => alchemyInvocation("read", { env, statePath: "x/prod", logLevel })).toThrow(
        /refusing/,
      );
    }
  });
});

describe("probe: the token is bound to account, store, stage and time", () => {
  test("another account, store or stage is refused", async () => {
    const token = await tokenFor();
    expect(() =>
      deployWith(token, { env: { ...env, CLOUDFLARE_ACCOUNT_ID: OTHER_ACCOUNT } }),
    ).toThrow(/refusing/);
    expect(() =>
      deployWith(token, { stateStore: { backend: "cloudflare", workerName: "acme-state" } }),
    ).toThrow(/refusing/);
    expect(() => deployWith(token, { stateStore: { backend: "local" } })).toThrow(/refusing/);
    expect(() => deployWith(token, { args: ["--stage", "pr-7"] })).toThrow(/refusing/);
    expect(() => deployWith(token)).not.toThrow();
  });

  test("a token for pr-7 does not open prod", async () => {
    const token = await tokenFor({ stage: "pr-7" });
    expect(() => deployWith(token)).toThrow(/refusing/);
    expect(() => deployWith(token, { args: ["--stage=pr-7"] })).not.toThrow();
  });

  test("a token is refused when the real clock reads earlier than its issue time, or past the limit", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(9_000_000);
      const token = await tokenFor();
      vi.setSystemTime(9_000_000 - 60_000);
      expect(() => deployWith(token)).toThrow(/refusing/);
      vi.setSystemTime(9_000_000 + STORE_TOKEN_MAX_AGE_MS + 1);
      expect(() => deployWith(token)).toThrow(/refusing/);
    } finally {
      vi.useRealTimers();
    }
  });

  test("the caller cannot set the clock the freshness check reads", async () => {
    // confirmStoreCurrent takes no issue time (it reads Date.now() itself) and alchemyInvocation takes
    // no clock: a caller that passes either keeps an expired token alive for no longer.
    vi.useFakeTimers();
    try {
      vi.setSystemTime(9_000_000);
      const old = await tokenFor({ now: 9_000_000 + 60 * 60 * 1000 });
      vi.setSystemTime(9_000_000 + STORE_TOKEN_MAX_AGE_MS + 1);
      expect(() => deployWith(old, { now: 9_000_000 + STORE_TOKEN_MAX_AGE_MS })).toThrow(
        /refusing/,
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("probe: dev", () => {
  test("the dev kind never targets the production stage", async () => {
    // Decision 0003: dev uses local state. `alchemy dev --stage prod` would run Alchemy's dev mode,
    // a plan and an apply with store updates on (alchemy/src/Cli/exec.ts:70-80), against prod.
    const token = await tokenFor();
    let invocation;
    try {
      invocation = alchemyInvocation("dev", { env, stateStore: STORE, storeChecked: token });
    } catch {
      return;
    }
    expect(invocation.args).not.toContain("prod");
  });

  test("vp run dev starts no Alchemy, so a fresh copy with no account still runs it", () => {
    const scripts = JSON.parse(
      readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
    ).scripts;
    expect(scripts.dev).not.toMatch(/alchemy|deploy\.mjs|state-/);
    // The old local migrate script is gone: Alchemy applies migrations to the local database.
    expect(scripts["infra:dev:migrate"]).toBeUndefined();
  });
});
