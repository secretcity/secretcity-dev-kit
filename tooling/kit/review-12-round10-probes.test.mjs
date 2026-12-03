// Round 10 probes (review of secretcity/secretcity-dev-kit#12 at 3ab40f588b22cf7c2adb918b22253e26cbf9e2a7).
// Part 1: the round 10 fix (NOTE/INCOMPLETE by outcome, no rejection after the apply began).
// Part 2: #9's guarantees on the merged tree (isEvaluation, secret names, BASELINE_CHECK_* stripping).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { resolveAppSecret } from "../../packages/app-worker/src/app-secret.mjs";
import { runApplyEngine } from "./infra-apply.mjs";
import { lockKey } from "./infra-lock.mjs";
import { makeContext } from "./infra.mjs";
import { localDevInvocation } from "./local-dev.mjs";
import { alchemyInvocation } from "./state-store.mjs";
import { codeFor, makeApplyContext, stackPlan, CREATE, STACK } from "./infra-test-kit.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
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
const offThrows = () => ({
  on: () => {},
  off: () => {
    throw new Error("off failed");
  },
});

describe("probe r10, part 1: the cleanup line follows the outcome", () => {
  test("N1: exit 0 and a cleanup failure: NOTE, no INCOMPLETE, no drift advice", async () => {
    const ctx = makeApplyContext();
    ctx.signals = offThrows();
    expect(await outcome(ctx)).toEqual({ exit: 0 });
    const text = ctx.errors.join("\n");
    expect(text).toMatch(/^NOTE: cleaning up failed \(off failed\)/m);
    expect(text).not.toMatch(/INCOMPLETE/);
    expect(text).not.toMatch(/infra:drift/);
  });

  test("N2: before the apply, the heartbeat stop throws with the lock held: exit 3, NOTE naming the lock and infra:unlock, no drift", async () => {
    const ctx = makeApplyContext({ ctx: { ask: async () => "no" } });
    ctx.timers = {
      setInterval: () => 1,
      clearInterval: () => {
        throw new Error("clearInterval failed");
      },
    };
    const result = await outcome(ctx);
    const id = lockIdOf(ctx);
    expect(result).toEqual({ exit: 3 });
    expect(applied(ctx)).toBe(false);
    const text = ctx.errors.join("\n");
    expect(text).toMatch(/^NOTE: cleaning up failed/m);
    expect(text).toContain(`vp run infra:unlock -- ${id}`);
    expect(text).not.toMatch(/INCOMPLETE|infra:drift/);
  });

  test("N3: exit 5 (the apply failed) and a cleanup failure: the cleanup line stays INCOMPLETE", async () => {
    const ctx = makeApplyContext({ engineOptions: { applyError: new Error("boom") } });
    ctx.signals = offThrows();
    expect(await outcome(ctx)).toEqual({ exit: 5 });
    const text = ctx.errors.join("\n");
    expect(text).toMatch(/^INCOMPLETE: cleaning up failed/m);
    expect(text).not.toMatch(/^NOTE: cleaning up failed/m);
  });

  test("N4: row 14 (applied and confirmed, lock not released): exit 5, INCOMPLETE, the lock id and infra:unlock; no NOTE", async () => {
    const ctx = makeApplyContext();
    const del = ctx.bucket.delete.bind(ctx.bucket);
    ctx.bucket.delete = async (key) => (applied(ctx) ? { ok: false, status: 500 } : del(key));
    const result = await outcome(ctx);
    const id = lockIdOf(ctx);
    expect(result).toEqual({ exit: 5 });
    const text = ctx.errors.join("\n");
    expect(text).toMatch(/^INCOMPLETE: applied and confirmed, but the lock was not released/m);
    expect(text).toContain(`vp run infra:unlock -- ${id}`);
    expect(text).not.toMatch(/^NOTE/m);
    expect(ctx.output.join("\n")).not.toMatch(/^DONE/m);
  });

  test("N5: a revoked Proxy thrown by the apply handle's close after a good apply: resolves 5, never rejects", async () => {
    const ctx = makeApplyContext();
    const plan0 = ctx.engine.plan.bind(ctx.engine);
    let calls = 0;
    ctx.engine.plan = async (options) => {
      const handle = await plan0(options);
      calls += 1;
      if (calls === 1)
        handle.close = async () => {
          const { proxy, revoke } = Proxy.revocable(new Error("x"), {});
          revoke();
          throw proxy;
        };
      return handle;
    };
    const result = await outcome(ctx);
    expect(applied(ctx)).toBe(true);
    expect(result).toEqual({ exit: 5 });
  });

  test("N6: a Stop before the apply keeps exit 3, lock released, no NOTE and no INCOMPLETE", async () => {
    const ctx = makeApplyContext({ ctx: { ask: async () => "no" } });
    expect(await outcome(ctx)).toEqual({ exit: 3 });
    expect(held(ctx)).toBe(false);
    expect(ctx.errors.join("\n")).not.toMatch(/^NOTE|^INCOMPLETE/m);
  });
});

describe("probe r10, part 2: a real run never sees isEvaluation", () => {
  const stackMode = join(root, "packages", "app-worker", "src", "stack-mode.mjs");
  const register = join(
    root,
    "packages",
    "baseline-check",
    "src",
    "stack-evaluator",
    "register.mjs",
  );
  const temp = mkdtempSync(join(tmpdir(), "r10-mark-"));
  afterAll(() => rmSync(temp, { recursive: true, force: true }));
  const mark = join(temp, "mark.mjs");
  writeFileSync(mark, 'globalThis[Symbol.for("secretcity.baseline-check.evaluating")] = true;\n');
  const probe = `import(${JSON.stringify(`file://${stackMode}`)}).then((m) => process.stdout.write(String(m.loadedMode.isEvaluation)));`;
  const isEvaluation = ({ env = {}, execArgv = [] }) => {
    const run = spawnSync(process.execPath, [...execArgv, "--input-type=module", "-e", probe], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    });
    return run.stdout.trim();
  };

  test("E1: the variable alone is not an evaluation", () => {
    expect(isEvaluation({ env: { BASELINE_CHECK_STACK_FILE: "/x/alchemy.run.ts" } })).toBe("false");
  });
  test("E2: the global mark alone (NODE_OPTIONS --import) is not an evaluation", () => {
    expect(isEvaluation({ env: { NODE_OPTIONS: `--import ${mark}` } })).toBe("false");
  });
  test("E3: the evaluator's own register.mjs through NODE_OPTIONS, without the variable, is not an evaluation", () => {
    expect(isEvaluation({ env: { NODE_OPTIONS: `--import ${register}` } })).toBe("false");
  });
  test("E4: control: mark and variable together are an evaluation", () => {
    expect(
      isEvaluation({
        env: { NODE_OPTIONS: `--import ${mark}`, BASELINE_CHECK_STACK_FILE: "/x/alchemy.run.ts" },
      }),
    ).toBe("true");
  });
  test("E5: a lowercase variable with the mark is not an evaluation", () => {
    expect(
      isEvaluation({
        env: { NODE_OPTIONS: `--import ${mark}`, baseline_check_stack_file: "/x/alchemy.run.ts" },
      }),
    ).toBe("false");
  });
});

describe("probe r10, part 2: secret names", () => {
  test.each([
    "cloudflare_api_token",
    "Cloudflare_Account_Id",
    "alchemy_password",
    "Alchemy_State_Token",
    "baseline_check_stack_file",
    "Baseline_Check_Stages",
  ])("S: %s is refused in any case, during an evaluation too, and nothing is read", (name) => {
    for (const isEvaluation of [false, true]) {
      let reads = 0;
      expect(() =>
        resolveAppSecret(name, {
          isEvaluation,
          isLocalDev: false,
          read: () => {
            reads += 1;
            return "value-never-read";
          },
        }),
      ).toThrow(/cannot be an app secret/);
      expect(reads).toBe(0);
    }
  });
});

describe("probe r10, part 2: BASELINE_CHECK_* never reaches Alchemy", () => {
  const dirty = {
    PATH: "/usr/bin",
    BASELINE_CHECK_STACK_FILE: "/x",
    BASELINE_CHECK_STAGES: "[]",
    KEEP_ME: "1",
  };
  test("I1: alchemyInvocation strips it for plan, read and bootstrap", () => {
    const built = [
      alchemyInvocation("plan", { env: dirty, stateStore: {} }),
      alchemyInvocation("read", { env: dirty, stateStore: {}, statePath: "demo-app/prod" }),
      alchemyInvocation("bootstrap", { env: { ...dirty } }),
    ];
    for (const invocation of built) {
      expect(Object.keys(invocation.env).filter((n) => n.startsWith("BASELINE_CHECK_"))).toEqual(
        [],
      );
      expect(invocation.env.KEEP_ME).toBe("1");
    }
  });
  test("I2: localDevInvocation strips it", () => {
    const { env } = localDevInvocation({ env: dirty });
    expect(Object.keys(env).filter((n) => n.startsWith("BASELINE_CHECK_"))).toEqual([]);
    expect(env.KEEP_ME).toBe("1");
  });

  const real = (args, env) =>
    spawnSync(process.execPath, ["tooling/kit/infra.mjs", ...args], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    });
  test.each([["plan"], ["drift"]])(
    "R: the real infra.mjs %s refuses with exit 3, names the variable and prints no value",
    (command) => {
      const run = real([command], { BASELINE_CHECK_ANYTHING: "value-must-not-print-r10j" });
      expect(run.status).toBe(3);
      expect(run.stderr).toContain("BASELINE_CHECK_ANYTHING");
      expect(run.stdout + run.stderr).not.toContain("value-must-not-print-r10j");
    },
  );

  const roots = [];
  afterAll(() => roots.forEach((folder) => rmSync(folder, { recursive: true, force: true })));
  test("F: an app .env holding BASELINE_CHECK_* and the shell's: the forked engine sees neither", async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "r10-fork-")));
    roots.push(base);
    mkdirSync(join(base, "tooling", "kit"), { recursive: true });
    const record = join(base, "engine-saw.json");
    writeFileSync(
      join(base, ".env"),
      "BASELINE_CHECK_STACK_FILE=/from/dotenv\nCLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef\n",
    );
    writeFileSync(
      join(base, "tooling", "kit", "infra.mjs"),
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(record)}, JSON.stringify(Object.keys(process.env)));
process.disconnect();
`,
    );
    const ctx = makeContext({
      command: "plan",
      base: `${base}/`,
      overrides: { out: () => {}, err: () => {} },
    });
    process.env.BASELINE_CHECK_STAGES = "[]";
    process.env.Baseline_Check_Mixed = "kept-other-case";
    let exit;
    try {
      exit = await ctx.runEngine({
        folder: base,
        engineCommand: "plan-engine",
        stackKey: "app",
        start: { args: [], commit: "a".repeat(40), remote: "https://github.com/acme/demo-app" },
      });
    } finally {
      delete process.env.BASELINE_CHECK_STAGES;
      delete process.env.Baseline_Check_Mixed;
    }
    expect(exit).toBe(0);
    const names = JSON.parse(readFileSync(record, "utf8"));
    expect(names.filter((name) => name.startsWith("BASELINE_CHECK_"))).toEqual([]);
  });
});
