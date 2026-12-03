// Round 6 review probes for the guarded production apply (pull request 12, head 4f2b5f8).
// The contract is the round 6 text of docs/design/guarded-apply.md ("Signals"): the first SIGINT,
// SIGTERM or SIGHUP starts an orderly stop, repeats of SIGTERM and SIGHUP are ignored, only a second
// SIGINT leaves at once, the handlers go only after the lock release, and the parent says "STOPPED
// before anything was applied" only before the engine's `applying` notice. A failing test is a
// finding in the round 6 verification report; tests marked "control" are expected to pass and
// prove a property. Everything runs against fakes and local processes; nothing reaches an account.
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { runApplyEngine } from "./infra-apply.mjs";
import { childChannel, runEngineInChild } from "./infra-child.mjs";
import { lockKey } from "./infra-lock.mjs";
import {
  CREATE,
  NOOP,
  codeFor,
  fakeEngine,
  fakeSignals,
  makeApplyContext,
  stackPlan,
} from "./infra-test-kit.mjs";

const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const folder = (name) => {
  const made = mkdtempSync(join(tmpdir(), `probe12r6-${name}-`));
  roots.push(made);
  return made;
};
const KIT = (name) => pathToFileURL(fileURLToPath(new URL(`./${name}`, import.meta.url))).href;
const PLAN = stackPlan([CREATE]);
const GOOD = codeFor(PLAN);
const lockObject = (ctx) => ctx.bucket.objects.get(lockKey("demo-app", "prod"));
const applied = (ctx) => ctx.log.includes("apply");
const engineRun = (ctx) => runApplyEngine({ code: GOOD, allowDestroy: false, stage: "prod" }, ctx);
const quiet = { on: () => {}, off: () => {} };

// ---------------------------------------------------------------------------------------------
// 1. The `applying` notice: where it is sent, and what happens when it cannot be delivered.
// ---------------------------------------------------------------------------------------------
describe("probe: the applying notice in the engine", () => {
  test("control: the notice is sent once, after the export and the store check, right before the apply", async () => {
    const ctx = makeApplyContext({ ctx: { applying: () => ctx.log.push("applying") } });
    expect(await engineRun(ctx)).toBe(0);
    const at = (entry) => ctx.log.indexOf(entry);
    expect(ctx.log.filter((entry) => entry === "applying")).toHaveLength(1);
    expect(at("confirmStore")).toBeLessThan(at("applying"));
    expect(at("applying")).toBeLessThan(at("apply"));
  });

  test("control: a stop at the stage prompt sends no notice", async () => {
    const ctx = makeApplyContext({
      ctx: { applying: () => ctx.log.push("applying"), ask: async () => "nope" },
    });
    expect(await engineRun(ctx)).toBe(3);
    expect(ctx.log).not.toContain("applying");
  });

  test("a context with no way to send the notice does not apply (fail closed, not `?.()`)", async () => {
    const ctx = makeApplyContext({ ctx: { applying: undefined } });
    const exit = await engineRun(ctx).catch(() => "threw");
    expect(applied(ctx)).toBe(false);
    expect(exit).not.toBe(0);
    expect(lockObject(ctx)).toBeUndefined();
  });

  test("a closed channel (the parent has gone) means the engine does not apply", async () => {
    const proc = new EventEmitter();
    proc.connected = true;
    proc.send = (message, callback) => {
      callback?.(null);
      return true;
    };
    const channel = childChannel(proc);
    const ctx = makeApplyContext({
      ctx: {
        // The parent goes away after the stage name was typed, during the export.
        confirmStore: async () => {
          proc.connected = false;
          proc.emit("disconnect");
          ctx.log.push("confirmStore");
          return { checkedAt: Date.now() };
        },
        applying: () => channel.notify("applying"),
      },
    });
    const exit = await engineRun(ctx).catch(() => "threw");
    expect(applied(ctx)).toBe(false);
    expect(exit).not.toBe(0);
    expect(lockObject(ctx)).toBeUndefined();
  });

  test("a send of the notice that fails (callback error) means the engine does not apply", async () => {
    const proc = new EventEmitter();
    proc.connected = true;
    proc.send = (message, callback) => {
      if (message.type === "applying") {
        setImmediate(() => callback?.(new Error("ERR_IPC_CHANNEL_CLOSED")));
        return false;
      }
      callback?.(null);
      return true;
    };
    const channel = childChannel(proc);
    const ctx = makeApplyContext({ ctx: { applying: () => channel.notify("applying") } });
    const exit = await engineRun(ctx).catch(() => "threw");
    expect(applied(ctx)).toBe(false);
    expect(exit).not.toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Wording after the apply has started: never "before anything was applied".
// ---------------------------------------------------------------------------------------------
describe("probe: an unexpected error after the apply started", () => {
  // The plan handle's close() is Alchemy's Scope.close; here the first handle's close throws once
  // the apply has run (a finaliser that fails).
  const closeThrows = () => {
    const log = [];
    const signals = fakeSignals();
    const engine = fakeEngine({ plans: [PLAN, stackPlan([NOOP])], log });
    const plan = engine.plan.bind(engine);
    let first = true;
    engine.plan = async (options) => {
      const handle = await plan(options);
      if (first) {
        first = false;
        handle.close = async () => {
          log.push("close");
          throw new Error("scope finaliser failed");
        };
      }
      return handle;
    };
    const ctx = makeApplyContext({ engine, signals, ctx: { log } });
    return { ctx, signals, log };
  };
  const outcomeOf = async (ctx) => {
    try {
      return { exit: await engineRun(ctx) };
    } catch (error) {
      return { threw: String(error?.message ?? error) };
    }
  };

  test("the lock is still released, and the handlers removed, when close throws in the finally", async () => {
    const { ctx, signals, log } = closeThrows();
    await outcomeOf(ctx);
    expect(log).toContain("apply");
    expect(lockObject(ctx)).toBeUndefined();
    expect(signals.count()).toBe(0);
  });

  test("it ends as exit 5 with INCOMPLETE, not a thrown error that main words as 'before anything was applied' (exit 3)", async () => {
    const { ctx, log } = closeThrows();
    const outcome = await outcomeOf(ctx);
    expect(log).toContain("apply");
    expect(outcome).toEqual({ exit: 5 });
    expect(ctx.errors.join("\n")).toMatch(/INCOMPLETE/);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Signals at every step, with fake signals (the handlers as the engine registers them).
// ---------------------------------------------------------------------------------------------
describe("probe: signals at each step", () => {
  test("control: SIGHUP while the lock is being taken stops, releases and applies nothing", async () => {
    const signals = fakeSignals();
    const ctx = makeApplyContext({ signals });
    const put = ctx.bucket.put.bind(ctx.bucket);
    let fired = false;
    ctx.bucket.put = async (key, ...rest) => {
      if (!fired && key === lockKey("demo-app", "prod")) {
        fired = true;
        signals.emit("SIGHUP");
      }
      return put(key, ...rest);
    };
    expect(await engineRun(ctx)).toBe(3);
    expect(applied(ctx)).toBe(false);
    expect(lockObject(ctx)).toBeUndefined();
    expect(signals.count()).toBe(0);
  });

  test("control: a SIGHUP and SIGTERM storm during the release is ignored; the release completes", async () => {
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals,
      ctx: {
        ask: (question, options) =>
          new Promise((resolve, reject) => {
            options?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
            signals.emit("SIGHUP");
          }),
      },
    });
    const remove = ctx.bucket.delete.bind(ctx.bucket);
    ctx.bucket.delete = async (key) => {
      for (let i = 0; i < 20; i += 1) signals.emit(i % 2 ? "SIGTERM" : "SIGHUP");
      expect(signals.count()).toBe(3);
      return remove(key);
    };
    expect(await engineRun(ctx)).toBe(3);
    expect(ctx.log.some((entry) => entry.startsWith("exit:"))).toBe(false);
    expect(lockObject(ctx)).toBeUndefined();
    expect(signals.count()).toBe(0);
  });

  test("control: SIGINT twice during the release leaves at once (130), as documented", async () => {
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals,
      ctx: {
        ask: (question, options) =>
          new Promise((resolve, reject) => {
            options?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
            signals.emit("SIGINT");
          }),
      },
    });
    const remove = ctx.bucket.delete.bind(ctx.bucket);
    ctx.bucket.delete = async (key) => {
      signals.emit("SIGINT");
      return remove(key);
    };
    await engineRun(ctx);
    expect(ctx.log).toContain("exit:130");
  });

  test("control: a signal during the apply after the notice gives exit 5 and releases", async () => {
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals,
      engineOptions: { onApply: () => signals.emit("SIGHUP") },
      ctx: { applying: () => ctx.log.push("applying") },
    });
    expect(await engineRun(ctx)).toBe(5);
    expect(lockObject(ctx)).toBeUndefined();
    expect(signals.count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
// 4. The parent's wording, with real child processes.
// ---------------------------------------------------------------------------------------------
function childProgram(dir, body) {
  const path = join(dir, "engine.mjs");
  writeFileSync(
    path,
    `const { childChannel } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const channel = childChannel();
await channel.waitForStart();
${body}
`,
  );
  return path;
}
const runChild = async (entry) => {
  const errors = [];
  const exit = await runEngineInChild({
    entry,
    args: [],
    start: {},
    ask: async () => "",
    signals: quiet,
    err: (line) => errors.push(line),
  });
  return { exit, errors: errors.join("\n") };
};

describe("probe: the parent's report of an unexpected end", () => {
  test("control: notice then SIGKILL at once, 40 times with a loaded parent: always INCOMPLETE, never STOPPED", async () => {
    const entry = childProgram(
      folder("race"),
      `channel.notify("applying");\nprocess.kill(process.pid, "SIGKILL");`,
    );
    const timer = setInterval(() => {
      const until = Date.now() + 15;
      while (Date.now() < until);
    }, 1);
    const seen = {};
    try {
      for (let i = 0; i < 40; i += 1) {
        const { exit } = await runChild(entry);
        seen[exit] = (seen[exit] ?? 0) + 1;
      }
    } finally {
      clearInterval(timer);
    }
    expect(seen).toEqual({ 5: 40 });
  }, 120_000);

  test("Ctrl-C twice after the notice (engine exits 130): the parent says the apply is incomplete and names the lock", async () => {
    const entry = childProgram(
      folder("twice"),
      `channel.notify("applying");\nawait new Promise((r) => setTimeout(r, 50));\nprocess.exit(130);`,
    );
    const { exit, errors } = await runChild(entry);
    expect(exit).toBe(130);
    expect(errors).toMatch(/INCOMPLETE/);
    expect(errors).toMatch(/infra:drift/);
    expect(errors).toMatch(/lock/);
  }, 30_000);

  test("SIGKILL after the notice: the INCOMPLETE line also says the lock was left and how it is cleared", async () => {
    const entry = childProgram(
      folder("kill"),
      `channel.notify("applying");\nawait new Promise((r) => setTimeout(r, 50));\nprocess.kill(process.pid, "SIGKILL");`,
    );
    const { exit, errors } = await runChild(entry);
    expect(exit).toBe(5);
    expect(errors).toMatch(/lock/);
    expect(errors).toMatch(/infra:unlock|stale/);
  }, 30_000);
});

// ---------------------------------------------------------------------------------------------
// 5. Real processes: the parent dies after the stage name was typed, before the apply.
// ---------------------------------------------------------------------------------------------
describe("probe: the parent dies between the typed stage name and the apply", () => {
  test("the engine does not apply when nobody can be told it is applying", async () => {
    const dir = folder("orphan");
    const out = join(dir, "out.log");
    writeFileSync(out, "");
    const engine = join(dir, "engine.mjs");
    writeFileSync(
      engine,
      `import { appendFileSync } from "node:fs";
const { childChannel } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const { runApplyEngine } = await import(${JSON.stringify(KIT("infra-apply.mjs"))});
const { lockKey } = await import(${JSON.stringify(KIT("infra-lock.mjs"))});
const kit = await import(${JSON.stringify(KIT("infra-test-kit.mjs"))});
const out = process.argv[2];
const channel = childChannel(process);
await channel.waitForStart();
const plan = kit.stackPlan([kit.CREATE]);
const ctx = kit.makeApplyContext({
  plans: [plan, kit.stackPlan([kit.NOOP])],
  engineOptions: { onApply: () => appendFileSync(out, "engine APPLIED\\n") },
  ctx: {
    signals: { on: (n, f) => process.on(n, f), off: (n, f) => process.off(n, f) },
    exitNow: (code) => process.exit(code),
    ask: (question, options) => channel.ask(question, options),
    applying: () => channel.notify("applying"),
  },
});
// The export and the store check are network calls; the parent dies while they run.
const confirm = ctx.confirmStore;
ctx.confirmStore = async () => {
  appendFileSync(out, "engine confirming\\n");
  await new Promise((resolve) => setTimeout(resolve, 600));
  return confirm();
};
let exit;
try {
  exit = await runApplyEngine({ code: kit.codeFor(plan), allowDestroy: false, stage: "prod" }, ctx);
} catch (error) {
  exit = "threw " + error.message;
}
appendFileSync(out, "engine exit " + exit + " lock-held " + ctx.bucket.objects.has(lockKey(kit.STACK, "prod")) + "\\n");
process.exit(0);
`,
    );
    const parent = join(dir, "parent.mjs");
    writeFileSync(
      parent,
      `import { appendFileSync } from "node:fs";
const { runEngineInChild } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const [entry, out] = process.argv.slice(2);
await runEngineInChild({
  entry, args: [out], cwd: process.cwd(), start: { args: [] },
  ask: async () => {
    appendFileSync(out, "parent answered\\n");
    // The person typed the stage name; then the parent is killed (kill -9, an OOM, a crash).
    setTimeout(() => process.kill(process.pid, "SIGKILL"), 150);
    return "prod";
  },
  err: (line) => appendFileSync(out, "parent err " + line + "\\n"),
});
`,
    );
    const proc = spawn(process.execPath, [parent, engine, out], {
      cwd: dir,
      detached: true,
      stdio: "ignore",
    });
    await new Promise((resolve) => proc.on("exit", resolve));
    const deadline = Date.now() + 20_000;
    while (!readFileSync(out, "utf8").includes("engine exit")) {
      if (Date.now() > deadline)
        throw new Error(`the engine never finished: ${readFileSync(out, "utf8")}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const log = readFileSync(out, "utf8");
    expect(log).toMatch(/parent answered/);
    expect(log, log).not.toMatch(/engine APPLIED/);
    expect(log, log).toMatch(/lock-held false/);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------
// 6. Real processes: signal storms on the whole job (the terminal closing, a shutdown).
// ---------------------------------------------------------------------------------------------
function jobPrograms(dir, { releaseDelay }) {
  const engine = join(dir, "engine.mjs");
  const parent = join(dir, "parent.mjs");
  writeFileSync(
    engine,
    `import { appendFileSync } from "node:fs";
const { childChannel } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const { runApplyEngine } = await import(${JSON.stringify(KIT("infra-apply.mjs"))});
const { lockKey } = await import(${JSON.stringify(KIT("infra-lock.mjs"))});
const kit = await import(${JSON.stringify(KIT("infra-test-kit.mjs"))});
const out = process.argv[2];
const channel = childChannel(process);
await channel.waitForStart();
const plan = kit.stackPlan([kit.CREATE]);
const ctx = kit.makeApplyContext({
  plans: [plan, kit.stackPlan([kit.NOOP])],
  ctx: {
    signals: { on: (n, f) => process.on(n, f), off: (n, f) => process.off(n, f) },
    exitNow: (code) => { appendFileSync(out, "engine exitNow " + code + "\\n"); process.exit(code); },
    ask: (question, options) => channel.ask(question, options),
    applying: () => channel.notify("applying"),
  },
});
const realDelete = ctx.bucket.delete;
ctx.bucket.delete = async (...args) => {
  appendFileSync(out, "engine release started\\n");
  await new Promise((resolve) => setTimeout(resolve, ${releaseDelay}));
  return realDelete(...args);
};
const exit = await runApplyEngine({ code: kit.codeFor(plan), allowDestroy: false, stage: "prod" }, ctx);
appendFileSync(out, "engine exit " + exit + " lock-held " + ctx.bucket.objects.has(lockKey(kit.STACK, "prod")) + "\\n");
process.exit(exit);
`,
  );
  writeFileSync(
    parent,
    `import { appendFileSync } from "node:fs";
const { runEngineInChild } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const [entry, out] = process.argv.slice(2);
const code = await runEngineInChild({
  entry, args: [out], cwd: process.cwd(), start: { args: [] },
  ask: (question, { signal } = {}) => new Promise((resolve) => {
    appendFileSync(out, "parent asked\\n");
    signal?.addEventListener("abort", () => resolve(""), { once: true });
  }),
  err: (line) => appendFileSync(out, "parent err " + line + "\\n"),
});
appendFileSync(out, "parent exit " + code + "\\n");
process.exit(0);
`,
  );
  return { engine, parent };
}
const waitFor = async (out, text) => {
  const deadline = Date.now() + 20_000;
  while (!readFileSync(out, "utf8").includes(text)) {
    if (Date.now() > deadline) throw new Error(`never saw "${text}": ${readFileSync(out, "utf8")}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
};
async function job({ releaseDelay = 400, script }) {
  const dir = folder("job");
  const out = join(dir, "out.log");
  writeFileSync(out, "");
  const { engine, parent } = jobPrograms(dir, { releaseDelay });
  const proc = spawn(process.execPath, [parent, engine, out], {
    cwd: dir,
    detached: true,
    stdio: "ignore",
  });
  const exited = new Promise((resolve) => proc.on("exit", resolve));
  await waitFor(out, "parent asked");
  await script({ group: -proc.pid, out });
  await exited;
  await new Promise((resolve) => setTimeout(resolve, 200));
  return readFileSync(out, "utf8");
}

describe("probe: signal storms on the whole job", () => {
  test("control: ten SIGHUPs to the job at the prompt, then more during the release: released, no exitNow", async () => {
    const log = await job({
      script: async ({ group, out }) => {
        for (let i = 0; i < 10; i += 1) process.kill(group, "SIGHUP");
        await waitFor(out, "engine release started");
        for (let i = 0; i < 10; i += 1) process.kill(group, i % 2 ? "SIGTERM" : "SIGHUP");
      },
    });
    expect(log, log).toMatch(/engine exit 3 lock-held false/);
    expect(log, log).not.toMatch(/exitNow/);
    expect(log, log).toMatch(/parent exit 3/);
  }, 60_000);

  test("control: SIGINT to the job, then SIGINT again during the release: leaves at once with 130", async () => {
    const log = await job({
      releaseDelay: 1500,
      script: async ({ group, out }) => {
        process.kill(group, "SIGINT");
        await waitFor(out, "engine release started");
        process.kill(group, "SIGINT");
      },
    });
    expect(log, log).toMatch(/engine exitNow 130/);
    expect(log, log).toMatch(/parent exit 130/);
  }, 60_000);
});
