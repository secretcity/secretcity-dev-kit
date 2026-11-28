import { expect, test } from "vite-plus/test";
import {
  SETTLE_CAP_MS,
  SETTLE_IDLE_MS,
  SETTLE_TOLERATED_CONNECTIONS,
  SHELL_WAIT_MS,
  SIGNED_IN_SHELL_SELECTOR,
  settlePage,
  type SettlePage,
} from "./page-settle.ts";

function fakePage(options: { shell: "found" | "timeout"; idle: "idle" | "timeout" }) {
  const calls: string[] = [];
  const page = {
    async waitForSelector(selector: string, config?: { timeout?: number }) {
      calls.push(`selector ${selector} ${config?.timeout}`);
      if (options.shell === "timeout") throw new Error("Waiting for selector timed out");
      return null;
    },
    async waitForNetworkIdle(config?: {
      idleTime?: number;
      timeout?: number;
      concurrency?: number;
    }) {
      calls.push(`idle ${config?.idleTime} ${config?.timeout} ${config?.concurrency}`);
      if (options.idle === "timeout") throw new Error("Timed out waiting for network idle");
    },
  } as unknown as SettlePage;
  return { page, calls };
}

test("waits for the signed-in shell, then a bounded network settle", async () => {
  const { page, calls } = fakePage({ shell: "found", idle: "idle" });
  await settlePage(page);
  expect(calls).toEqual([
    `selector ${SIGNED_IN_SHELL_SELECTOR} ${SHELL_WAIT_MS}`,
    `idle ${SETTLE_IDLE_MS} ${SETTLE_CAP_MS} ${SETTLE_TOLERATED_CONNECTIONS}`,
  ]);
});

test("a page that never idles (live agent dock) still settles", async () => {
  const { page } = fakePage({ shell: "found", idle: "timeout" });
  await expect(settlePage(page)).resolves.toBeUndefined();
});

test("a page without the signed-in shell still settles and is left for the shell check to fail", async () => {
  const { page, calls } = fakePage({ shell: "timeout", idle: "idle" });
  await expect(settlePage(page)).resolves.toBeUndefined();
  expect(calls).toHaveLength(2);
});

test("the settle is capped at a few seconds", () => {
  expect(SETTLE_CAP_MS).toBeLessThanOrEqual(5_000);
  expect(SETTLE_TOLERATED_CONNECTIONS).toBeGreaterThan(0);
});
