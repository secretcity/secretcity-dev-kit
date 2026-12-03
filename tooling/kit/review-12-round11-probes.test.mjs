// Round 11 probes (review of secretcity/secretcity-dev-kit#12 at 8623d9c1a1e64c9aa46aea7150d83ce3d4d1806b).
// The error name in the INCOMPLETE line, main()'s own unexpected-error line, and the BASELINE_CHECK_*
// refusal before any file is read (a real .env that would block if it were read). No account, no network.
/* eslint-disable no-control-regex -- the probes look for raw terminal control characters on purpose */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { runApplyEngine } from "./infra-apply.mjs";
import { main as infraMain } from "./infra.mjs";
import { codeFor, makeApplyContext, stackPlan, CREATE } from "./infra-test-kit.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const GOOD = codeFor(stackPlan([CREATE]));

// After the apply began, the first plan handle's close throws `thrown()` (the N5 route).
async function afterApplyThrowing(thrown) {
  const ctx = makeApplyContext();
  const plan0 = ctx.engine.plan.bind(ctx.engine);
  let calls = 0;
  ctx.engine.plan = async (options) => {
    const handle = await plan0(options);
    calls += 1;
    if (calls === 1)
      handle.close = async () => {
        throw thrown();
      };
    return handle;
  };
  const result = await runApplyEngine({ code: GOOD, allowDestroy: false, stage: "prod" }, ctx).then(
    (exit) => ({ exit }),
    (error) => ({ threw: String(error?.message ?? error) }),
  );
  return { result, applied: ctx.log.includes("apply"), text: ctx.errors.join("\n") };
}

class NameThrows extends Error {
  get name() {
    throw new Error("name getter");
  }
}

describe("probe r11: the error name in the INCOMPLETE line", () => {
  test("R11-A: a TypeError after the apply began is named in the INCOMPLETE line", async () => {
    const run = await afterApplyThrowing(() => new TypeError("boom"));
    expect(run.applied).toBe(true);
    expect(run.result).toEqual({ exit: 5 });
    expect(run.text).toMatch(
      /^INCOMPLETE: an unexpected error after the apply began \(TypeError: boom\)/m,
    );
  });

  test("R11-B: an error whose name getter throws, after the apply began: exit 5, worded 'an error', never rejects", async () => {
    const run = await afterApplyThrowing(() => new NameThrows("hidden"));
    expect(run.applied).toBe(true);
    expect(run.result).toEqual({ exit: 5 });
    expect(run.text).toMatch(
      /^INCOMPLETE: an unexpected error after the apply began \(an error\)/m,
    );
  });

  test("R11-C: a name with terminal control characters is escaped", async () => {
    const run = await afterApplyThrowing(() => {
      const error = new Error("m");
      error.name = "Evil\u001b]0;title\u0007\u001b[2J";
      return error;
    });
    expect(run.result).toEqual({ exit: 5 });
    expect(run.text).toMatch(/^INCOMPLETE:/m);
    expect(run.text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f\u009b]/);
  });
});

describe("probe r11: main()'s own unexpected-error line (before anything is applied)", () => {
  const throwing = (thrown) => ({
    readText: () => {
      throw thrown();
    },
  });
  const runMain = async (thrown) => {
    const lines = [];
    const saved = console.error;
    console.error = (line) => lines.push(String(line));
    try {
      const value = await infraMain({
        argv: ["plan"],
        env: { PATH: "/usr/bin" },
        base: `${mkdtempSync(join(tmpdir(), "r11-main-"))}/`,
        overrides: throwing(thrown),
      }).then(
        (exit) => ({ exit }),
        (error) => ({ threw: String(error?.message ?? error) }),
      );
      return { value, text: lines.join("\n") };
    } finally {
      console.error = saved;
    }
  };

  test("R11-D: an error whose name getter throws: main resolves 3 with a STOP line, never rejects", async () => {
    const run = await runMain(() => new NameThrows("hidden"));
    expect(run.value).toEqual({ exit: 3 });
    expect(run.text).toMatch(
      /^STOP: an unexpected error stopped this before anything was applied/m,
    );
  });

  test("R11-E: a revoked Proxy: main resolves 3, never rejects", async () => {
    const run = await runMain(() => {
      const { proxy, revoke } = Proxy.revocable(new Error("x"), {});
      revoke();
      return proxy;
    });
    expect(run.value).toEqual({ exit: 3 });
  });

  test("R11-F: the unexpected-error line escapes control characters in the message", async () => {
    const run = await runMain(() => new Error("bad\u001b]0;title\u0007\u001b[2J"));
    expect(run.value).toEqual({ exit: 3 });
    expect(run.text).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f\u009b]/);
  });
});

describe("probe r11: the BASELINE_CHECK_* refusal reads no file and loads no credential", () => {
  // A real process, a real base folder whose .env and service.yaml are named pipes: reading either
  // blocks, so a read shows as a timeout. No readText override.
  const runReal = (command, env) => {
    const dir = mkdtempSync(join(tmpdir(), "r11-fifo-"));
    try {
      for (const name of [".env", "service.yaml", "pnpm-workspace.yaml"])
        expect(spawnSync("mkfifo", [join(dir, name)]).status).toBe(0);
      const script = `const { main } = await import(${JSON.stringify(pathToFileURL(join(here, "infra.mjs")).href)});
process.exitCode = await main({ argv: ${JSON.stringify(command)}, env: process.env, base: ${JSON.stringify(`${dir}/`)} });
process.exit();`;
      return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
        encoding: "utf8",
        timeout: 20_000,
        env: env,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  for (const command of [["plan"], ["drift"], ["apply", "ABCD-1234-EFGH"], ["state-export"]]) {
    test(`R11-G: ${command[0]} with BASELINE_CHECK_STAGES set exits 3 without opening .env, and prints no value`, () => {
      const run = runReal(command, {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        BASELINE_CHECK_STAGES: "value-r11-never-printed",
        CLOUDFLARE_API_TOKEN: "placeholder-token-r11-never-printed",
      });
      expect(run.signal, "timed out: a file was read").toBeNull();
      expect(run.status, run.stderr).toBe(3);
      expect(run.stderr).toMatch(/^STOP: BASELINE_CHECK_STAGES is set/m);
      expect(run.stderr + run.stdout).not.toContain("value-r11-never-printed");
      expect(run.stderr + run.stdout).not.toContain("placeholder-token-r11-never-printed");
    });
  }

  test("R11-H: a variable name carrying control characters is printed escaped", async () => {
    const lines = [];
    const saved = console.error;
    console.error = (line) => lines.push(String(line));
    try {
      const code = await infraMain({
        argv: ["plan"],
        env: { PATH: "/usr/bin", "BASELINE_CHECK_\u001b[2J": "1" },
        base: "/nonexistent/",
      });
      expect(code).toBe(3);
    } finally {
      console.error = saved;
    }
    expect(lines.join("\n")).not.toMatch(/[\u0000-\u0008\u000b-\u001f\u007f\u009b]/);
  });
});
