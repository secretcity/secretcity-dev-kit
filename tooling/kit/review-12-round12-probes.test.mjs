// Round 12 probes (review of secretcity/secretcity-dev-kit#12 at ecc6b83241d5ec68c1ddd61ae5aa1f96b2e3fabd).
// main()'s catch with hostile known errors (Stop with a throwing message or exit getter, an error whose
// instanceof check throws) and a reporter that throws. No account, no network.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { Stop } from "./infra-guard.mjs";
import { main as infraMain } from "./infra.mjs";

const runMain = async ({ thrown, err }) => {
  const lines = [];
  const saved = console.error;
  console.error = (line) => lines.push(String(line));
  try {
    const overrides = {};
    if (thrown)
      overrides.readText = () => {
        throw thrown();
      };
    if (err) overrides.err = err;
    const value = await infraMain({
      argv: ["plan"],
      env: { PATH: "/usr/bin" },
      base: `${mkdtempSync(join(tmpdir(), "r12-main-"))}/`,
      overrides,
    }).then(
      (exit) => ({ exit }),
      (error) => ({ threw: String(error?.message ?? error) }),
    );
    return { value, text: lines.join("\n") };
  } finally {
    console.error = saved;
  }
};

describe("probe r12: main()'s catch never rejects", () => {
  test("R12-6: a Stop whose message getter throws: exit 3 and a STOP line", async () => {
    const run = await runMain({
      thrown: () => {
        const stop = new Stop("x");
        Object.defineProperty(stop, "message", {
          get() {
            throw new Error("no");
          },
        });
        return stop;
      },
    });
    expect(run.value).toEqual({ exit: 3 });
    expect(run.text).toMatch(/^STOP: /m);
  });

  test("R12-7: a Stop whose exit getter throws: exit 3", async () => {
    const run = await runMain({
      thrown: () => {
        const stop = new Stop("x");
        Object.defineProperty(stop, "exit", {
          get() {
            throw new Error("no");
          },
        });
        return stop;
      },
    });
    expect(run.value).toEqual({ exit: 3 });
    expect(run.text).toMatch(/^STOP: x/m);
  });

  test("R12-8: a Proxy whose getPrototypeOf trap throws (instanceof throws): exit 3", async () => {
    const run = await runMain({
      thrown: () =>
        new Proxy(new Error("x"), {
          getPrototypeOf() {
            throw new Error("trap");
          },
        }),
    });
    expect(run.value).toEqual({ exit: 3 });
    expect(run.text).toMatch(
      /^STOP: an unexpected error stopped this before anything was applied/m,
    );
  });

  test("R12-9: a reporter that throws on a known Stop: exit 3, and the fallback STOP line", async () => {
    const run = await runMain({
      err: () => {
        throw new Error("stream gone");
      },
    });
    expect(run.value).toEqual({ exit: 3 });
    expect(run.text).toMatch(/^STOP: an error stopped this before anything was applied/m);
  });
});
