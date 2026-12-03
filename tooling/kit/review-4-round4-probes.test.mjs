// Round 4 review probes for the store token's clock (pull request 4). A failing test is a finding.
// No account, no network, no process.
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import {
  STATE_STORE_VERSION_BINDING,
  alchemyInvocation,
  confirmStoreCurrent,
} from "./state-store.mjs";

const ACCOUNT = "0123456789abcdef0123456789abcdef";
const env = { CLOUDFLARE_API_TOKEN: "t".repeat(40), CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
const STORE = { backend: "cloudflare", workerName: "alchemy-state-store" };
const ok = (result) => ({ status: 200, ok: true, body: { success: true, result } });
const reader = {
  async get(path) {
    if (path.includes("/workers/scripts/")) {
      return ok({ bindings: [{ name: STATE_STORE_VERSION_BINDING, text: "8" }] });
    }
    if (path.endsWith("/domains/managed")) return ok({ enabled: false });
    if (path.endsWith("/domains/custom")) return ok({ domains: [] });
    return ok({});
  },
};

afterEach(() => vi.useRealTimers());

describe("probe: the token's age is measured from the real check", () => {
  test("a token whose issue time the caller set in the future is refused once the real check is older than the limit", async () => {
    // confirmStoreCurrent still takes `now` from its caller (state-store.mjs:340). Issued with
    // now = real + 20 minutes, the token becomes usable 20 minutes later, when the check it rests
    // on is 20 minutes old, and stays usable for ten more.
    vi.useFakeTimers();
    const realCheck = 5_000_000;
    vi.setSystemTime(realCheck);
    const token = await confirmStoreCurrent({
      reader,
      accountId: ACCOUNT,
      stateStore: STORE,
      expectedVersion: 8,
      now: realCheck + 20 * 60_000,
    });
    vi.setSystemTime(realCheck + 21 * 60_000);
    expect(() =>
      alchemyInvocation("deploy", { env, stateStore: STORE, storeChecked: token }),
    ).toThrow(/refusing/);
  });

  test("the dev kind refuses for every backend, with or without a token", () => {
    for (const stateStore of [STORE, { backend: "local" }, undefined]) {
      expect(() => alchemyInvocation("dev", { env: {}, stateStore })).toThrow(/refusing/);
    }
  });
});
