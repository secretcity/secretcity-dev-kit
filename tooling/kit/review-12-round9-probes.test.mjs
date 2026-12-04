// Round 9 probes (review of secretcity/secretcity-dev-kit#12 at 052d0ec6321e03663d7c19f0968ad34e2654d3b3).
// In-process: every route out of runApplyEngine after the apply began must resolve, never reject;
// the before-apply path must keep exit 3 (or a rejection main words as 3), nothing applied, lock released.
import { describe, expect, test } from "vite-plus/test";
import { runApplyEngine } from "./infra-apply.mjs";
import { lockKey } from "./infra-lock.mjs";
import { Stop } from "./infra-guard.mjs";
import { codeFor, makeApplyContext, stackPlan, CREATE, STACK } from "./infra-test-kit.mjs";

const PLAN = stackPlan([CREATE]);
const GOOD = codeFor(PLAN);
const held = (ctx) => ctx.bucket.objects.has(lockKey(STACK, "prod"));
const outcome = (ctx) =>
  runApplyEngine({ code: GOOD, allowDestroy: false, stage: "prod" }, ctx).then(
    (exit) => ({ exit }),
    (error) => ({ threw: String(error?.message ?? error) }),
  );
const applied = (ctx) => ctx.log.includes("apply");
const lockIdOf = (ctx) => /lock {8}taken (\S+)/.exec(ctx.output.join("\n"))?.[1];

describe("probe r9: no rejection once the apply began (in-process)", () => {
  test("A: ctx.err always throws after the apply, and the apply fails: resolves 5", async () => {
    const ctx = makeApplyContext({ engineOptions: { applyError: new Error("boom") } });
    const push = ctx.err;
    ctx.err = (line) => {
      if (applied(ctx)) throw new Error("stderr is gone");
      push(line);
    };
    const result = await outcome(ctx);
    expect(applied(ctx)).toBe(true);
    expect(result).toEqual({ exit: 5 });
  });

  test("B: ctx.out throws once ('apply done'), then ctx.err throws once (the unexpected-error print): resolves 5", async () => {
    const ctx = makeApplyContext();
    const out = ctx.out;
    const err = ctx.err;
    let outThrown = false;
    let errThrown = false;
    ctx.out = (line) => {
      if (!outThrown && line.startsWith("apply       done")) {
        outThrown = true;
        throw new TypeError("stdout write failed");
      }
      out(line);
    };
    ctx.err = (line) => {
      if (!errThrown && line.startsWith("INCOMPLETE: an unexpected error")) {
        errThrown = true;
        throw new Error("stderr write failed");
      }
      err(line);
    };
    const result = await outcome(ctx);
    expect(applied(ctx)).toBe(true);
    expect(result).toEqual({ exit: 5 });
  });

  test("C: ctx.out always throws after the apply: resolves 5, lock released", async () => {
    const ctx = makeApplyContext();
    const out = ctx.out;
    ctx.out = (line) => {
      if (applied(ctx)) throw new Error("stdout is gone");
      out(line);
    };
    const result = await outcome(ctx);
    expect(result).toEqual({ exit: 5 });
    expect(held(ctx)).toBe(false);
  });

  test("D: an error whose message cannot be read, thrown by the re-plan scope close after a good apply: resolves 5", async () => {
    const ctx = makeApplyContext();
    const plan0 = ctx.engine.plan.bind(ctx.engine);
    let calls = 0;
    ctx.engine.plan = async (options) => {
      const handle = await plan0(options);
      calls += 1;
      if (calls === 2)
        handle.close = async () => {
          const error = new Error("x");
          Object.defineProperty(error, "message", {
            get() {
              throw new Error("message getter");
            },
          });
          throw error;
        };
      return handle;
    };
    const result = await outcome(ctx);
    expect(applied(ctx)).toBe(true);
    expect(result).toEqual({ exit: 5 });
  });

  test("E: a Stop from the re-plan close after a good apply: 5, never 3", async () => {
    const ctx = makeApplyContext();
    const plan0 = ctx.engine.plan.bind(ctx.engine);
    let calls = 0;
    ctx.engine.plan = async (options) => {
      const handle = await plan0(options);
      calls += 1;
      if (calls === 2)
        handle.close = async () => {
          throw new Stop("refusal from the re-plan close");
        };
      return handle;
    };
    expect(await outcome(ctx)).toEqual({ exit: 5 });
  });

  test("F: lock.stop throws (the heartbeat clear fails) after a good apply: 5, INCOMPLETE naming the lock and infra:unlock", async () => {
    const ctx = makeApplyContext();
    ctx.timers = {
      setInterval: () => 1,
      clearInterval: () => {
        if (applied(ctx)) throw new Error("clearInterval failed");
      },
    };
    const result = await outcome(ctx);
    const id = lockIdOf(ctx);
    expect(id).toBeDefined();
    expect(result).toEqual({ exit: 5 });
    const text = ctx.errors.join("\n");
    expect(text).toMatch(/^INCOMPLETE/m);
    expect(text).toContain(`vp run infra:unlock -- ${id}`);
  });

  test("G: signals.off throws and the cleanup print throws too after a good apply: resolves, never rejects", async () => {
    const ctx = makeApplyContext();
    const err = ctx.err;
    ctx.signals = {
      on: () => {},
      off: () => {
        throw new Error("off failed");
      },
    };
    ctx.err = (line) => {
      if (line.startsWith("INCOMPLETE: cleaning up failed")) throw new Error("print failed");
      err(line);
    };
    const result = await outcome(ctx);
    expect(result.threw).toBeUndefined();
  });

  test("H: an INCOMPLETE line is never printed with exit 0 (docs: 'INCOMPLETE: ' is exit 5); signals.off throws after a good apply", async () => {
    const ctx = makeApplyContext();
    ctx.signals = {
      on: () => {},
      off: () => {
        throw new Error("off failed");
      },
    };
    const result = await outcome(ctx);
    const incomplete = ctx.errors.some((line) => line.startsWith("INCOMPLETE"));
    expect({ exit: result.exit, incomplete }).not.toEqual({ exit: 0, incomplete: true });
  });

  test("I: good apply, release answers not released (HTTP 500): 5, 'applied and confirmed', the lock id and the unlock command", async () => {
    const ctx = makeApplyContext();
    const del = ctx.bucket.delete.bind(ctx.bucket);
    ctx.bucket.delete = async (key) => (applied(ctx) ? { ok: false, status: 500 } : del(key));
    const result = await outcome(ctx);
    const id = lockIdOf(ctx);
    expect(result).toEqual({ exit: 5 });
    const text = ctx.errors.join("\n");
    expect(text).toContain("INCOMPLETE: applied and confirmed, but the lock was not released");
    expect(text).toContain(`vp run infra:unlock -- ${id}`);
  });
});

describe("probe r9: the before-apply path is unchanged (in-process)", () => {
  test("J: a Stop before the apply (the stage name not typed): 3, nothing applied, lock released, no INCOMPLETE", async () => {
    const ctx = makeApplyContext({ ctx: { ask: async () => "no" } });
    const result = await outcome(ctx);
    expect(result).toEqual({ exit: 3 });
    expect(applied(ctx)).toBe(false);
    expect(held(ctx)).toBe(false);
    expect(ctx.errors.join("\n")).not.toMatch(/INCOMPLETE/);
  });

  test("K: an unexpected error before the apply: rejects (main words it 3), nothing applied, lock released", async () => {
    const ctx = makeApplyContext();
    const out = ctx.out;
    ctx.out = (line) => {
      if (line.startsWith("plan code")) throw new TypeError("early");
      out(line);
    };
    const result = await outcome(ctx);
    expect(result.threw).toBe("early");
    expect(applied(ctx)).toBe(false);
    expect(held(ctx)).toBe(false);
  });

  test("L: a cleanup failure before the apply (signals.off throws) keeps exit 3 and prints no INCOMPLETE", async () => {
    const ctx = makeApplyContext({ ctx: { ask: async () => "no" } });
    ctx.signals = {
      on: () => {},
      off: () => {
        throw new Error("off failed");
      },
    };
    const result = await outcome(ctx);
    expect(result).toEqual({ exit: 3 });
    expect(applied(ctx)).toBe(false);
    expect(ctx.errors.join("\n")).not.toMatch(/^INCOMPLETE/m);
  });
});
