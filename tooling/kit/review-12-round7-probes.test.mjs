// Round 7 review probes for the guarded production apply (pull request 12, head 89be3dc).
// The contract is the round 7 text of docs/design/guarded-apply.md ("Signals" and the exit-code
// table): before it applies, the engine sends `applying` and waits for the parent's reply; with no
// reply (closed channel, failed send, timeout, disconnect, no way to send) it exits 3 with the lock
// released and nothing applied, and before step 12 a signal releases the lock and exits 3. A failing
// test is a finding in the round 7 verification report; tests marked "control" are expected to pass
// and prove a property. Everything runs against fakes and local processes; nothing reaches an account.
// R7_RUNS repeats each real-process kill point (default 2; the review ran it with 30).
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { runApplyEngine } from "./infra-apply.mjs";
import { childChannel } from "./infra-child.mjs";
import { lockKey } from "./infra-lock.mjs";
import {
  CREATE,
  DELETE,
  codeFor,
  fakeSignals,
  makeApplyContext,
  stackPlan,
} from "./infra-test-kit.mjs";

const RUNS = Number(process.env.R7_RUNS ?? 2);
const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const folder = (name) => {
  const made = mkdtempSync(join(tmpdir(), `probe12r7-${name}-`));
  roots.push(made);
  return made;
};
const KIT = (name) => pathToFileURL(fileURLToPath(new URL(`./${name}`, import.meta.url))).href;
const PLAN = stackPlan([CREATE]);
const GOOD = codeFor(PLAN);
const lockObject = (ctx) => ctx.bucket.objects.get(lockKey("demo-app", "prod"));
const applied = (ctx) => ctx.log.includes("apply");
const engineRun = (ctx) => runApplyEngine({ code: GOOD, allowDestroy: false, stage: "prod" }, ctx);

/** A fake IPC end for childChannel: `sent` records what the child sent. */
function fakeProc() {
  const proc = new EventEmitter();
  proc.connected = true;
  proc.sent = [];
  proc.send = (message, callback) => {
    proc.sent.push(message);
    callback?.(null);
    return true;
  };
  return proc;
}

// ---------------------------------------------------------------------------------------------
// 1. A signal or a lost lock while the engine waits for the reply (before step 12).
// ---------------------------------------------------------------------------------------------
describe("probe: an interruption during the wait for the reply", () => {
  test("Ctrl-C while the engine waits for the reply: nothing is applied, exit 3 (no checkpoint after the wait)", async () => {
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals,
      ctx: {
        applying: async () => {
          ctx.log.push("applying");
          // The person presses Ctrl-C while the reply is on its way.
          signals.emit("SIGINT");
        },
      },
    });
    const exit = await engineRun(ctx);
    expect(applied(ctx), ctx.log.join(" ")).toBe(false);
    expect(exit).toBe(3);
    expect(lockObject(ctx)).toBeUndefined();
  });

  test("the lock lost while the engine waits for the reply: Alchemy's apply is not called", async () => {
    let beat;
    const ctx = makeApplyContext({
      ctx: { timers: { setInterval: (fn) => ((beat = fn), 1), clearInterval: () => {} } },
    });
    ctx.applying = async () => {
      ctx.log.push("applying");
      // Someone runs infra:unlock while the reply is on its way; the next heartbeat finds it gone.
      ctx.bucket.objects.delete(lockKey("demo-app", "prod"));
      beat?.();
      await new Promise((resolve) => setTimeout(resolve, 50));
    };
    const exit = await engineRun(ctx);
    expect(ctx.errors.join("\n")).toMatch(/lock/);
    expect(applied(ctx), ctx.log.join(" ") + " exit " + exit).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. The reply itself: late, early, for something else, and a disconnect.
// ---------------------------------------------------------------------------------------------
describe("probe: the reply", () => {
  test("control: a reply that arrives after the timeout does not count, and does not throw", async () => {
    const proc = fakeProc();
    const channel = childChannel(proc);
    const waiting = channel.notify("applying", { timeoutMs: 40 });
    await expect(waiting).rejects.toThrow(/did not answer/);
    expect(() => proc.emit("message", { type: "ack", for: "applying" })).not.toThrow();
  });

  test("control: an engine whose reply comes late does not apply, exits 3 and releases", async () => {
    const proc = fakeProc();
    const channel = childChannel(proc);
    proc.send = (message, callback) => {
      callback?.(null);
      if (message.type === "applying")
        setTimeout(() => proc.emit("message", { type: "ack", for: "applying" }), 120);
      return true;
    };
    const ctx = makeApplyContext({
      ctx: { applying: () => channel.notify("applying", { timeoutMs: 40 }) },
    });
    const exit = await engineRun(ctx);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(exit).toBe(3);
    expect(applied(ctx)).toBe(false);
    expect(lockObject(ctx)).toBeUndefined();
  });

  test("control: a reply sent before the notice, or for another notice, does not satisfy it", async () => {
    const proc = fakeProc();
    const channel = childChannel(proc);
    proc.emit("message", { type: "ack", for: "applying" });
    const waiting = channel.notify("applying", { timeoutMs: 60 });
    proc.emit("message", { type: "ack", for: "something-else" });
    proc.emit("message", { type: "ack" });
    proc.emit("message", { type: "answer", id: 1, answer: "prod" });
    await expect(waiting).rejects.toThrow(/did not answer/);
  });

  test("control: a disconnect during the wait rejects at once, not after the timeout", async () => {
    const proc = fakeProc();
    const channel = childChannel(proc);
    const begun = Date.now();
    const waiting = channel.notify("applying", { timeoutMs: 5000 });
    setTimeout(() => {
      proc.connected = false;
      proc.emit("disconnect");
    }, 20);
    await expect(waiting).rejects.toThrow(/went away/);
    expect(Date.now() - begun).toBeLessThan(1000);
  });

  test("control: the real context's default wait is the documented few seconds (5 s), not unbounded", async () => {
    const proc = fakeProc();
    const channel = childChannel(proc);
    const begun = Date.now();
    await expect(channel.notify("applying")).rejects.toThrow(/did not answer/);
    expect(Date.now() - begun).toBeGreaterThanOrEqual(4900);
    expect(Date.now() - begun).toBeLessThan(7000);
  }, 10_000);
});

// ---------------------------------------------------------------------------------------------
// 3. Real processes: the parent is SIGKILLed at each point. The engine may apply only after the
//    parent recorded `applying` and replied.
// ---------------------------------------------------------------------------------------------
function programs(dir) {
  const engine = join(dir, "engine.mjs");
  const parent = join(dir, "parent.mjs");
  writeFileSync(
    engine,
    `import { appendFileSync } from "node:fs";
const { childChannel } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const { runApplyEngine } = await import(${JSON.stringify(KIT("infra-apply.mjs"))});
const { lockKey } = await import(${JSON.stringify(KIT("infra-lock.mjs"))});
const kit = await import(${JSON.stringify(KIT("infra-test-kit.mjs"))});
const [out, delayAt, timeoutMs, releaseDelay] = process.argv.slice(2);
const log = (line) => appendFileSync(out, line + "\\n");
const channel = childChannel(process);
try {
  await channel.waitForStart();
} catch (error) {
  log("engine exit 3 lock-held false (never started)");
  process.exit(3);
}
const plan = kit.stackPlan([kit.CREATE]);
const ctx = kit.makeApplyContext({
  plans: [plan, kit.stackPlan([kit.NOOP])],
  engineOptions: { onApply: () => log("engine APPLIED") },
  ctx: {
    signals: { on: (n, f) => process.on(n, f), off: (n, f) => process.off(n, f) },
    exitNow: (code) => { log("engine exitNow " + code); process.exit(code); },
    ask: (question, options) => channel.ask(question, options),
    applying: async () => {
      log("engine notice sent");
      await channel.notify("applying", { timeoutMs: Number(timeoutMs) });
      log("engine reply received");
    },
  },
});
const slow = (fn) => async (...args) => { await new Promise((r) => setTimeout(r, 600)); return fn(...args); };
if (delayAt === "export") ctx.engine.readState = slow(ctx.engine.readState.bind(ctx.engine));
if (delayAt === "confirm") ctx.confirmStore = slow(ctx.confirmStore);
if (Number(releaseDelay) > 0) {
  const del = ctx.bucket.delete;
  ctx.bucket.delete = async (...args) => { await new Promise((r) => setTimeout(r, Number(releaseDelay))); return del(...args); };
}
let exit;
try {
  exit = await runApplyEngine({ code: kit.codeFor(plan), allowDestroy: false, stage: "prod" }, ctx);
} catch (error) {
  exit = "threw " + error.message;
}
for (const line of ctx.errors) log("engine err " + line);
log("engine exit " + exit + " lock-held " + ctx.bucket.objects.has(lockKey(kit.STACK, "prod")));
process.exit(typeof exit === "number" ? exit : 3);
`,
  );
  writeFileSync(
    parent,
    `import { appendFileSync } from "node:fs";
import { fork } from "node:child_process";
const { runEngineInChild } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const [entry, out, mode, ...engineArgs] = process.argv.slice(2);
const log = (line) => appendFileSync(out, line + "\\n");
const die = () => process.kill(process.pid, "SIGKILL");
const forkProcess = (file, args, options) => {
  const child = fork(file, args, options);
  const emit = child.emit.bind(child);
  child.emit = (name, message, ...rest) => {
    if (name !== "message" || message?.type !== "applying") return emit(name, message, ...rest);
    log("parent got applying");
    if (mode === "ackwait") { die(); return true; }
    if (mode === "late") {
      setTimeout(() => { log("parent records late"); emit(name, message, ...rest); }, 700);
      return true;
    }
    const result = emit(name, message, ...rest);
    log("parent recorded and replied");
    if (mode === "afterack") die();
    if (mode === "afterack-later") setTimeout(die, 30);
    return result;
  };
  return child;
};
const code = await runEngineInChild({
  entry, args: [out, ...engineArgs], cwd: process.cwd(), start: { args: [] },
  forkProcess,
  ask: async () => {
    log("parent asked");
    if (mode === "prompt") die();
    if (mode === "answered") setImmediate(die);
    if (mode === "export" || mode === "confirm") setTimeout(die, 150);
    return "prod";
  },
  err: (line) => log("parent err " + line),
});
log("parent exit " + code);
process.exit(0);
`,
  );
  return { engine, parent };
}
const waitFor = async (out, pattern) => {
  const deadline = Date.now() + 20_000;
  while (!pattern.test(readFileSync(out, "utf8"))) {
    if (Date.now() > deadline)
      throw new Error(`never saw ${pattern}: ${readFileSync(out, "utf8")}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};
async function once(mode, { delayAt = "none", timeoutMs = 5000, releaseDelay = 0 } = {}) {
  const dir = folder(mode);
  const out = join(dir, "out.log");
  writeFileSync(out, "");
  const { engine, parent } = programs(dir);
  const proc = spawn(
    process.execPath,
    [parent, engine, out, mode, delayAt, String(timeoutMs), String(releaseDelay)],
    { cwd: dir, detached: true, stdio: "ignore" },
  );
  await new Promise((resolve) => proc.on("exit", resolve));
  await waitFor(out, /engine exit/);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const log = readFileSync(out, "utf8");
  if (process.env.R7_OUTCOMES) {
    const engineExit = /engine exit (\S+)/.exec(log)?.[1];
    const parentExit = /parent exit (\S+)/.exec(log)?.[1] ?? "none (killed)";
    appendFileSync(
      process.env.R7_OUTCOMES,
      `${mode}${releaseDelay ? "+slow-release" : ""} applied=${log.includes("engine APPLIED")} engine=${engineExit} lock-held=${/lock-held true/.test(log)} parent=${parentExit} parent-incomplete=${/parent err INCOMPLETE/.test(log)}\n`,
    );
  }
  return log;
}
/** The one rule: the engine applies only after the parent recorded `applying` and replied. */
const neverWithoutReply = (log) => {
  if (!log.includes("engine APPLIED")) return;
  expect(log.indexOf("parent recorded and replied"), log).toBeGreaterThanOrEqual(0);
  expect(log.indexOf("engine reply received"), log).toBeLessThan(log.indexOf("engine APPLIED"));
};

describe("probe: SIGKILL of the parent at each point (real processes)", () => {
  const before = [
    ["prompt", {}, "at the stage prompt, before an answer"],
    ["answered", {}, "right after the stage name was typed"],
    ["export", { delayAt: "export" }, "during the state export"],
    ["confirm", { delayAt: "confirm" }, "during the store check"],
    ["ackwait", {}, "after it received `applying`, before it replied"],
  ];
  for (const [mode, options, when] of before) {
    test(
      `control: killed ${when}: never applied, lock released, engine exit 3 (${RUNS} runs)`,
      async () => {
        for (let i = 0; i < RUNS; i += 1) {
          const log = await once(mode, options);
          expect(log, log).not.toMatch(/engine APPLIED/);
          expect(log, log).toMatch(/engine exit 3 lock-held false/);
          expect(log, log).not.toMatch(/parent exit/);
        }
      },
      60_000 + RUNS * 10_000,
    );
  }

  for (const mode of ["afterack", "afterack-later"]) {
    test(
      `control: killed right after it recorded and replied (${mode}): the engine finishes on its own and releases (${RUNS} runs)`,
      async () => {
        for (let i = 0; i < RUNS; i += 1) {
          const log = await once(mode);
          neverWithoutReply(log);
          // Nobody is left to report; the engine's own output (inherited stdio) is all the person gets.
          expect(log, log).toMatch(/engine exit (0|3) lock-held false/);
          if (mode === "afterack") expect(log, log).not.toMatch(/parent exit/);
        }
      },
      60_000 + RUNS * 10_000,
    );
  }
});

describe("probe: a reply that comes after the engine gave up (real processes)", () => {
  test("control: the engine does not apply and exits 3 with the lock released", async () => {
    const log = await once("late", { timeoutMs: 400 });
    expect(log, log).not.toMatch(/engine APPLIED/);
    expect(log, log).toMatch(/engine exit 3 lock-held false/);
  }, 30_000);

  test("the parent does not call an engine that exited 3 'INCOMPLETE ... after it began applying' (late reply, slow release)", async () => {
    const log = await once("late", { timeoutMs: 400, releaseDelay: 900 });
    expect(log, log).not.toMatch(/engine APPLIED/);
    expect(log, log).toMatch(/engine exit 3 lock-held false/);
    expect(log, log).toMatch(/parent exit 3/);
    // The engine said nothing was applied; the parent must not contradict it with exit 3.
    expect(log, log).not.toMatch(/parent err INCOMPLETE/);
  }, 30_000);
});

// ---------------------------------------------------------------------------------------------
// 4. Two round 7 claims the pull request's own tests do not pin (each mutation left them green).
// ---------------------------------------------------------------------------------------------
describe("probe: claims without a test of their own", () => {
  test("control: a close that throws on a stop before the apply still releases the lock and removes the handlers", async () => {
    const signals = fakeSignals();
    const ctx = makeApplyContext({ signals, plans: [stackPlan([DELETE])] });
    const plan = ctx.engine.plan.bind(ctx.engine);
    ctx.engine.plan = async (options) => {
      const handle = await plan(options);
      handle.close = async () => {
        throw new Error("the scope would not close");
      };
      return handle;
    };
    const exit = await runApplyEngine(
      { code: codeFor(stackPlan([DELETE])), allowDestroy: false, stage: "prod" },
      ctx,
    );
    expect(exit).toBe(3);
    expect(lockObject(ctx)).toBeUndefined();
    expect(signals.count()).toBe(0);
  });

  test("control: Ctrl-C twice names the lock id and the unlock command before it leaves (130)", async () => {
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals,
      ctx: {
        ask: async () => {
          signals.emit("SIGINT");
          signals.emit("SIGINT");
          return "";
        },
      },
    });
    await engineRun(ctx);
    const id = /lock {8}taken (\S+)/.exec(ctx.output.join("\n"))?.[1];
    expect(id).toBeTruthy();
    expect(ctx.log).toContain("exit:130");
    const note = ctx.errors.find((line) => line.includes("leaving now"));
    expect(note, ctx.errors.join("\n")).toContain(`vp run infra:unlock -- ${id}`);
    expect(ctx.errors.indexOf(note)).toBe(0);
  });
});
