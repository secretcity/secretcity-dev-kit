// `infra:plan`, `infra:drift`, and the argument and name guards they share. The plan and the drift
// check are read-only: no call here may write to the bucket or apply anything.
import { describe, expect, test } from "vite-plus/test";
import {
  EXIT,
  Stop,
  Usage,
  accountProblem,
  escapeForDisplay,
  hasPreviewSegment,
  namesProblem,
  parseApplyArguments,
  parsePlanArguments,
  parseStage,
  parseUnlockArguments,
  toolProblem,
} from "./infra-guard.mjs";
import { runDrift, runPlan, runPlanFromClone } from "./infra-plan.mjs";
import {
  ACCOUNT,
  CREATE,
  NOOP,
  codeFor,
  fakeEngine,
  makeApplyContext,
  stackPlan,
} from "./infra-test-kit.mjs";

const writes = (ctx) => ctx.bucket.calls.filter((call) => ["put", "delete"].includes(call.op));

describe("plan", () => {
  test("prints the plan, then the code and the apply line, and writes nothing", async () => {
    const plan = stackPlan([CREATE]);
    const ctx = makeApplyContext({ plans: [plan] });
    expect(await runPlan([], ctx)).toBe(0);
    expect(ctx.output).toContain(`PLAN CODE: ${codeFor(plan)}`);
    expect(ctx.output.at(-1)).toBe(`apply it:   vp run infra:apply ${codeFor(plan)}`);
    expect(writes(ctx)).toEqual([]);
    expect(ctx.log).not.toContain("apply");
  });

  test("another account gives no code, with the reason", async () => {
    const base = makeApplyContext().settings();
    const other = makeApplyContext({
      plans: [stackPlan([CREATE])],
      ctx: { settings: () => ({ ...base, pinnedAccount: "f".repeat(32) }) },
    });
    expect(await runPlan([], other)).toBe(0);
    expect(other.output.join("\n")).toMatch(/NO PLAN CODE: /);
  });

  test("the plan and the drift check run from a fresh clone that is removed afterwards", async () => {
    for (const [command, engineCommand] of [
      ["plan", "plan-engine"],
      ["drift", "drift-engine"],
    ]) {
      const ctx = makeApplyContext({ plans: [stackPlan([NOOP])] });
      await runPlanFromClone([], ctx, command);
      expect(ctx.log.slice(0, 5)).toEqual([
        "tempFolder",
        "clone:https://github.com/acme/demo-app:main",
        "install",
        "confirmClone",
        `engine:${engineCommand}`,
      ]);
      expect(ctx.log.at(-1)).toBe("removeFolder");
    }
  });

  test("the plan from a clone refuses a local state backend and a missing record", async () => {
    const base = makeApplyContext().settings();
    const local = makeApplyContext({
      ctx: { settings: () => ({ ...base, stateStore: { ...base.stateStore, backend: "local" } }) },
    });
    await expect(runPlanFromClone([], local)).rejects.toThrow(/backend is local/);
    const unrecorded = makeApplyContext({ ctx: { recordedRepository: async () => undefined } });
    await expect(runPlanFromClone([], unrecorded)).rejects.toThrow(/no record/);
    expect(unrecorded.log).not.toContain("tempFolder");
  });

  test("a stack file that read other state store settings gives no plan", async () => {
    const engine = fakeEngine({ plans: [stackPlan([CREATE])], log: [] });
    const ctx = makeApplyContext({
      engine: {
        ...engine,
        plan: async (options) => ({
          ...(await engine.plan(options)),
          stackSettings: { stateStore: { workerName: "someone-else" } },
        }),
      },
    });
    await expect(runPlan([], ctx)).rejects.toThrow(/different state store settings/);
  });

  test("a store that is not current stops it with exit 3 and never creates it", async () => {
    const ctx = makeApplyContext({
      ctx: { storeCheck: async () => ({ store: "missing", bucket: "present", bucketName: "b" }) },
    });
    await expect(runPlan([], ctx)).rejects.toBeInstanceOf(Stop);
    expect(writes(ctx)).toEqual([]);
  });

  test("a public bucket stops it", async () => {
    const ctx = makeApplyContext({
      ctx: { storeCheck: async () => ({ store: "current", bucket: "public", bucketName: "b" }) },
    });
    await expect(runPlan([], ctx)).rejects.toThrow(/reachable from the internet/);
  });
});

describe("BASELINE_CHECK_* in the shell", () => {
  const dirty = () =>
    makeApplyContext({
      ctx: { env: { PATH: "/usr/bin", BASELINE_CHECK_SECRETS: "placeholder" } },
    });
  test("plan, drift and their parent refuse it before reading anything", async () => {
    for (const run of [
      (ctx) => runPlan([], ctx),
      (ctx) => runDrift([], ctx),
      (ctx) => runPlanFromClone([], ctx, "plan"),
    ]) {
      const ctx = dirty();
      await expect(run(ctx)).rejects.toThrow(/BASELINE_CHECK_SECRETS is set in this shell/);
      expect(ctx.bucket.calls).toEqual([]);
    }
  });
});

describe("drift", () => {
  test("a clean state is IN SYNC (exit 0) and changes nothing", async () => {
    const ctx = makeApplyContext({ plans: [stackPlan([NOOP])] });
    expect(await runDrift([], ctx)).toBe(EXIT.done);
    expect(ctx.output.at(-1)).toBe("IN SYNC");
    expect(writes(ctx)).toEqual([]);
  });

  test("a pending change is DRIFT (exit 4)", async () => {
    const ctx = makeApplyContext({ plans: [stackPlan([CREATE])] });
    expect(await runDrift([], ctx)).toBe(EXIT.drift);
    expect(ctx.output.at(-1)).toMatch(/^DRIFT: 1 pending/);
  });

  test("a resource changed in the account is DRIFT (exit 4)", async () => {
    const engine = makeApplyContext({ plans: [stackPlan([NOOP])] }).engine;
    const scanning = {
      ...engine,
      scanDrift: async () => ({ resources: [{ fqn: "Users", status: "drifted" }] }),
    };
    const ctx = makeApplyContext({ ctx: { engine: scanning } });
    expect(await runDrift([], ctx)).toBe(EXIT.drift);
    expect(ctx.output.at(-1)).toMatch(/1 drifted/);
  });
});

describe("arguments", () => {
  test("plan and drift take --stage prod and --json, each once", () => {
    expect(parsePlanArguments([])).toEqual({ stage: "prod", json: false });
    expect(parsePlanArguments(["--json", "--stage", "prod"])).toEqual({
      stage: "prod",
      json: true,
    });
    for (const bad of [
      ["--json", "--json"],
      ["--stage"],
      ["--stage", "dev"],
      ["--stage", "prod", "--stage", "prod"],
      ["--apply"],
      ["prod"],
    ]) {
      expect(() => parsePlanArguments(bad), bad.join(" ")).toThrow(Usage);
    }
  });

  test("a pr-<n> stage is read as a whole string, and the checked string is the one passed on", () => {
    expect(parseStage("pr-12", ["pr"])).toBe("pr-12");
    for (const bad of [
      "pr-0",
      "pr-012",
      "pr-1\npr-2",
      "pr-1 ",
      "xpr-1",
      "pr-",
      "PR-1",
      "pr-1-x",
      "",
    ]) {
      expect(() => parseStage(bad, ["pr"]), JSON.stringify(bad)).toThrow(Usage);
    }
  });

  test("apply takes one code and optionally --allow-destroy once", () => {
    expect(parseApplyArguments(["FSX3-1JKX-TGVQ"])).toEqual({
      code: "FSX3-1JKX-TGVQ",
      allowDestroy: false,
    });
    expect(parseApplyArguments(["fsx31jkxtgvq", "--allow-destroy"])).toEqual({
      code: "FSX3-1JKX-TGVQ",
      allowDestroy: true,
    });
    for (const bad of [
      [],
      ["--allow-destroy"],
      ["FSX3-1JKX-TGVQ", "FSX3-1JKX-TGVQ"],
      ["x".repeat(80)],
      ["FSX3-1JKX-TGVQ", "--allow-destroy", "--allow-destroy"],
    ]) {
      expect(() => parseApplyArguments(bad)).toThrow(Usage);
    }
  });

  test("unlock takes exactly one 32-character lowercase hexadecimal id", () => {
    expect(parseUnlockArguments(["a".repeat(32)])).toEqual({ lockId: "a".repeat(32) });
    for (const bad of [
      [],
      ["a".repeat(31)],
      ["A".repeat(32)],
      ["a".repeat(32), "b".repeat(32)],
      ["../etc"],
      ["g".repeat(32)],
    ]) {
      expect(() => parseUnlockArguments(bad)).toThrow(Usage);
    }
  });
});

describe("account, names and tools", () => {
  test("the pin must be a 32-character id equal to the credentials' account", () => {
    expect(accountProblem({ pinned: ACCOUNT, fromEnvironment: ACCOUNT })).toBeUndefined();
    for (const [pinned, fromEnvironment] of [
      [undefined, ACCOUNT],
      ["", ACCOUNT],
      [ACCOUNT, undefined],
      [ACCOUNT, `${ACCOUNT} `],
      [ACCOUNT, "f".repeat(32)],
      [12345, ACCOUNT],
      ["ABCDEF".repeat(5) + "AB", ACCOUNT],
    ]) {
      expect(accountProblem({ pinned, fromEnvironment }), String(pinned)).toEqual(
        expect.any(String),
      );
    }
  });

  test("a stack or store name with a pr-<number> segment is refused; lookalikes are not", () => {
    for (const name of ["pr-1", "app-pr-12", "pr-3-app", "a-pr-7-b"])
      expect(hasPreviewSegment(name), name).toBe(true);
    for (const name of ["apr-1", "pr-x", "pr1", "xpr-1-x", "app-pr", "pr--1"])
      expect(hasPreviewSegment(name), name).toBe(false);
    expect(namesProblem({ stack: "demo-app", stateStore: undefined })).toBeUndefined();
    expect(namesProblem({ stack: "Demo" })).toEqual(expect.any(String));
    expect(namesProblem({ stack: "a_b" })).toEqual(expect.any(String));
    expect(namesProblem({ stack: "demo-app", stateStore: { workerName: "state-pr-9" } })).toMatch(
      /pr-<number>/,
    );
  });

  test("tools must be the catalog's pins", () => {
    const catalog = { alchemy: "1", cloudflare: "1" };
    expect(toolProblem({ installed: { alchemy: "1", cloudflare: "1" }, catalog })).toBeUndefined();
    for (const installed of [{ alchemy: "2", cloudflare: "1" }, { alchemy: "1" }, {}]) {
      expect(toolProblem({ installed, catalog })).toEqual(expect.any(String));
    }
  });

  test("text printed from a file is shown without control characters", () => {
    expect(escapeForDisplay("a\u001b[31mb\nc‮d")).not.toMatch(/[\u0000-\u001f‮]/);
  });
});
