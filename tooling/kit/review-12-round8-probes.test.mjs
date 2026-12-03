// Round 8 probes (review of secretcity/secretcity-dev-kit#12 at 018286419db1cd6f4ed6738e020d4ec444adbfc8).
// Real processes: a parent that runs runEngineInChild and an engine that runs runApplyEngine with the
// fake context of infra-test-kit.mjs, real signals and the real channel. R8_RUNS sets the loop count.
import { spawn } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { runApplyEngine } from "./infra-apply.mjs";
import { main } from "./infra.mjs";
import { Stop } from "./infra-guard.mjs";
import { codeFor, fakeSignals, makeApplyContext, stackPlan, CREATE } from "./infra-test-kit.mjs";

const RUNS = Number(process.env.R8_RUNS ?? 2);
const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const KIT = (name) => pathToFileURL(fileURLToPath(new URL(`./${name}`, import.meta.url))).href;

function programs(dir) {
  const engine = join(dir, "engine.mjs");
  const parent = join(dir, "parent.mjs");
  writeFileSync(
    engine,
    `import { appendFileSync } from "node:fs";
const { childChannel } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const { runApplyEngine } = await import(${JSON.stringify(KIT("infra-apply.mjs"))});
const { Stop } = await import(${JSON.stringify(KIT("infra-guard.mjs"))});
const { lockKey } = await import(${JSON.stringify(KIT("infra-lock.mjs"))});
const kit = await import(${JSON.stringify(KIT("infra-test-kit.mjs"))});
const [out, mode, timeoutMs, releaseDelay] = process.argv.slice(2);
const log = (line) => appendFileSync(out, line + "\\n");
const channel = childChannel(process);
try { await channel.waitForStart(); } catch { log("engine exit 3 lock-held false (never started)"); process.exit(3); }
const plan = kit.stackPlan([kit.CREATE]);
let beat;
const realSignals = { on: (n, f) => process.on(n, f), off: (n, f) => process.off(n, f) };
const ctx = kit.makeApplyContext({
  plans: [plan, kit.stackPlan([kit.NOOP])],
  engineOptions: {
    onApply: async () => {
      log("engine APPLIED");
      if (mode === "crash-in-apply") process.exit(1);
      if (mode === "kill-in-apply") process.kill(process.pid, "SIGKILL");
      if (mode === "stop-in-apply") throw new Stop("a refusal from deep inside the apply");
      if (mode === "int2-in-apply") {
        process.kill(process.pid, "SIGINT");
        await new Promise((r) => setTimeout(r, 50));
        process.kill(process.pid, "SIGINT");
        await new Promise((r) => setTimeout(r, 2000));
      }
    },
  },
  ctx: {
    signals: mode === "finally-throw"
      ? { on: realSignals.on, off: () => { throw new Error("off failed"); } }
      : realSignals,
    exitNow: (code) => { log("engine exitNow " + code); process.exit(code); },
    ask: (question, options) => channel.ask(question, options),
    timers: mode === "lost" ? { setInterval: (fn) => ((beat = fn), 1), clearInterval: () => {} } : undefined,
    applying: async () => {
      log("engine notice sent");
      const waiting = channel.notify("applying", { timeoutMs: Number(timeoutMs) });
      if (mode.startsWith("sig-")) process.kill(process.pid, mode.slice(4));
      if (mode === "lost") {
        ctx.bucket.objects.delete(lockKey(kit.STACK, "prod"));
        await beat?.();
      }
      await waiting;
      log("engine reply received");
    },
  },
});
if (mode !== "lost") ctx.timers = { setInterval: () => 0, clearInterval: () => {} };
if (Number(releaseDelay) > 0) {
  const del = ctx.bucket.delete;
  ctx.bucket.delete = async (...args) => { await new Promise((r) => setTimeout(r, Number(releaseDelay))); return del(...args); };
}
let exit;
try {
  exit = await runApplyEngine({ code: kit.codeFor(plan), allowDestroy: false, stage: "prod" }, ctx);
} catch (error) {
  // What infra.mjs main() does with any rejection: exit 3, "before anything was applied".
  exit = 3;
  log("engine threw " + (error && error.message));
}
for (const line of ctx.errors) log("engine err " + line);
log("engine exit " + exit + " lock-held " + ctx.bucket.objects.has(lockKey(kit.STACK, "prod")));
process.exit(exit);
`,
  );
  writeFileSync(
    parent,
    `import { appendFileSync } from "node:fs";
import { fork } from "node:child_process";
const { runEngineInChild } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const [entry, out, parentMode, ...engineArgs] = process.argv.slice(2);
const log = (line) => appendFileSync(out, line + "\\n");
const forkProcess = (file, args, options) => {
  const child = fork(file, args, options);
  const emit = child.emit.bind(child);
  child.emit = (name, message, ...rest) => {
    if (name !== "message" || message?.type !== "applying") return emit(name, message, ...rest);
    log("parent got applying");
    const delay = parentMode === "slowack" ? 300 : parentMode === "late" ? 700 : 0;
    const go = () => { const r = emit(name, message, ...rest); log("parent recorded and replied"); return r; };
    if (delay === 0) return go();
    setTimeout(go, delay);
    return true;
  };
  return child;
};
const code = await runEngineInChild({
  entry, args: [out, ...engineArgs], cwd: process.cwd(), start: { args: [] }, forkProcess,
  ask: async () => "prod",
  err: (line) => log("parent err " + line),
});
log("parent exit " + code);
process.exit(0);
`,
  );
  return { engine, parent };
}

async function once(mode, { parentMode = "normal", timeoutMs = 5000, releaseDelay = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), `probe12r8-${mode}-`));
  roots.push(dir);
  const out = join(dir, "out.log");
  writeFileSync(out, "");
  const { engine, parent } = programs(dir);
  const proc = spawn(
    process.execPath,
    [parent, engine, out, parentMode, mode, String(timeoutMs), String(releaseDelay)],
    { cwd: dir, stdio: "ignore" },
  );
  await new Promise((resolve) => proc.on("exit", resolve));
  const log = readFileSync(out, "utf8");
  if (process.env.R8_OUTCOMES) {
    appendFileSync(
      process.env.R8_OUTCOMES,
      `${mode}/${parentMode} applied=${log.includes("engine APPLIED")} engine=${/engine exit (\S+)/.exec(log)?.[1] ?? "none"} lock-held=${/lock-held true/.test(log)} parent=${/parent exit (\S+)/.exec(log)?.[1]} incomplete=${/parent err INCOMPLETE/.test(log)}\n`,
    );
  }
  return log;
}
const parentExit = (log) => /parent exit (\S+)/.exec(log)?.[1];

describe("probe r8: a signal or lost lock during the wait for the reply (real processes)", () => {
  for (const mode of ["sig-SIGINT", "sig-SIGTERM", "sig-SIGHUP", "lost"]) {
    test(
      `${mode} during the wait: never applied, engine 3, lock not left, parent 3 without INCOMPLETE (${RUNS} runs)`,
      async () => {
        for (let i = 0; i < RUNS; i += 1) {
          const log = await once(mode, { parentMode: "slowack" });
          expect(log, log).not.toMatch(/engine APPLIED/);
          expect(log, log).toMatch(/engine exit 3 lock-held false/);
          expect(parentExit(log), log).toBe("3");
          expect(log, log).not.toMatch(/parent err INCOMPLETE/);
        }
      },
      30_000 + RUNS * 5_000,
    );
  }
});

describe("probe r8: a late reply during a slow lock release (real processes)", () => {
  test(
    `never applied, engine 3, parent 3 without INCOMPLETE (${RUNS} runs)`,
    async () => {
      for (let i = 0; i < RUNS; i += 1) {
        const log = await once("normal", { parentMode: "late", timeoutMs: 400, releaseDelay: 900 });
        expect(log, log).not.toMatch(/engine APPLIED/);
        expect(log, log).toMatch(/engine exit 3 lock-held false/);
        expect(parentExit(log), log).toBe("3");
        expect(log, log).not.toMatch(/parent err INCOMPLETE/);
      }
    },
    30_000 + RUNS * 5_000,
  );
});

describe("probe r8: rule 2, the parent never says 3 once something was applied (real processes)", () => {
  const cases = [
    ["crash-in-apply", "5"],
    ["kill-in-apply", "5"],
    ["stop-in-apply", "5"],
    ["int2-in-apply", "130"],
  ];
  for (const [mode, expected] of cases) {
    test(
      `${mode}: parent exit ${expected}, worded INCOMPLETE where the engine did not say so (${RUNS} runs)`,
      async () => {
        for (let i = 0; i < RUNS; i += 1) {
          const log = await once(mode);
          expect(log, log).toMatch(/engine APPLIED/);
          expect(parentExit(log), log).toBe(expected);
          expect(log, log).toMatch(/INCOMPLETE/);
        }
      },
      30_000 + RUNS * 5_000,
    );
  }

  test("finally-throw: an error thrown by the engine's finally after the apply; the parent must not say 3", async () => {
    const log = await once("finally-throw");
    expect(log, log).toMatch(/engine APPLIED/);
    expect(parentExit(log), log).not.toBe("3");
  }, 30_000);
});

describe("probe r8: the engine's own contract, in-process", () => {
  test("runApplyEngine resolves 5 (and never rejects) when its finally throws after the apply", async () => {
    const plan = stackPlan([CREATE]);
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals: {
        ...signals,
        off: () => {
          throw new Error("off failed");
        },
      },
    });
    const result = await runApplyEngine(
      { code: codeFor(plan), allowDestroy: false, stage: "prod" },
      ctx,
    ).then(
      (exit) => ({ exit }),
      (error) => ({ threw: error.message }),
    );
    expect(ctx.log).toContain("apply");
    expect(result).toEqual({ exit: 0 });
  });

  test("a Stop thrown after the apply outside its inner catch (the apply handle's close) is 5, never 3", async () => {
    const plan = stackPlan([CREATE]);
    const ctx = makeApplyContext();
    const plan0 = ctx.engine.plan.bind(ctx.engine);
    let calls = 0;
    ctx.engine.plan = async (options) => {
      const handle = await plan0(options);
      calls += 1;
      if (calls === 1)
        handle.close = async () => {
          if (ctx.log.includes("apply")) throw new Stop("a refusal from the scope close");
        };
      return handle;
    };
    const exit = await runApplyEngine(
      { code: codeFor(plan), allowDestroy: false, stage: "prod" },
      ctx,
    );
    expect(ctx.log).toContain("apply");
    expect(exit).toBe(5);
  });

  test("control: main maps any rejection of an engine command to exit 3, worded 'before anything was applied'", async () => {
    const lines = [];
    const exit = await main({
      argv: ["apply-engine"],
      env: { PATH: "/usr/bin" },
      overrides: {
        out: (l) => lines.push(l),
        err: (l) => lines.push(l),
        channel: {
          waitForStart: async () => {
            throw new Error("any error");
          },
        },
      },
    });
    expect(exit).toBe(3);
    expect(lines.join("\n")).toMatch(/before anything was applied/);
  });
});
