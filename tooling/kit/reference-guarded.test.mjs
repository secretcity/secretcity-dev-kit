// The reference stack through the guarded commands with the stack's own `stackSettings` (read from
// apps/reference/alchemy.run.ts, not a fake): the adopt guard runs for `--stack reference`, and the
// reference stack refuses every adopted and every deferred-adoption row, because it never adopts.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { Stop } from "./infra-guard.mjs";
import { runApply } from "./infra-apply.mjs";
import { runPlan } from "./infra-plan.mjs";
import { STACKS, stackFlagFor, stateStoreProblem, takeStackFlag } from "./infra-stacks.mjs";
import { parseApplyArguments, parseUnlockArguments } from "./infra-guard.mjs";
import { planCode, planDocument } from "./plan-code.mjs";
import { stateStoreHash } from "./infra-plan.mjs";
import { readReferenceStackSettings } from "./reference-plan.mjs";
import {
  ACCOUNT,
  COMMIT,
  NOOP,
  STORE,
  TOOLS,
  makeApplyContext,
  node,
  stackPlan,
} from "./infra-test-kit.mjs";

const NAME = "secretcity-dev-kit-reference";
const root = fileURLToPath(new URL("../../", import.meta.url));
const source = readFileSync(`${root}apps/reference/alchemy.run.ts`, "utf8");
const exported = readReferenceStackSettings();

test("the release includes a single lowercase account digest", () => {
  expect(readFileSync(`${root}apps/reference/production-account.sha256`, "utf8")).toMatch(
    /^[a-f0-9]{64}\n$/,
  );
});

const settings = {
  stack: NAME,
  stackKey: "reference",
  folder: "apps/reference",
  branch: "release",
  stateStore: STORE,
  repository: "acme/demo-app",
  pinnedAccount: createHash("sha256").update(ACCOUNT).digest("hex"),
  accountId: ACCOUNT,
  tools: { installed: { ...TOOLS }, catalog: { ...TOOLS } },
};
const named = (nodes) => {
  const plan = stackPlan(nodes);
  plan.stack.name = NAME;
  return plan;
};
const codeOf = (plan) =>
  planCode({
    stack: NAME,
    stage: "prod",
    folder: "apps/reference",
    commit: COMMIT,
    account: ACCOUNT,
    stateStore: stateStoreHash(STORE),
    tools: TOOLS,
    plan: planDocument(plan),
  });
const contextFor = (plans) =>
  makeApplyContext({
    plans,
    // The stack's own exported settings, as the engine reads them from the module.
    engineOptions: { stackSettings: exported.value },
    ctx: {
      settings: () => settings,
      checkout: () => ({ commit: COMMIT, label: "origin/release" }),
      checkoutForApply: () => ({ commit: COMMIT }),
    },
  });

/** The reason a command stopped with, or "" when it ran through. */
const stopped = async (run) => {
  try {
    await run();
  } catch (error) {
    if (error instanceof Stop) return error.message;
    throw error;
  }
  return "";
};

const WORKER = (type, action, extra = {}) =>
  node("Reference", action, {
    type,
    props: { name: NAME },
    state: { instanceId: "w1", status: "created", props: { name: NAME } },
    extra,
  });
const ADOPTED = WORKER("Cloudflare.Worker", "adopted");
const DEFERRED_CREATE = node("Reference", "create", {
  type: "Cloudflare.Worker",
  props: { name: NAME },
  extra: { deferredAdoption: { adopt: true } },
});
const DEFERRED_REPLACE = WORKER("Cloudflare.Worker", "replace", {
  deferredAdoption: { adopt: true },
});

describe("the stack exports the settings the guarded commands read", () => {
  test("stackSettings holds the stack name, the state store and an undefined adoptWorker", () => {
    expect(exported.present).toBe(true);
    expect(exported.keys.sort()).toEqual(["adoptWorker", "stackName", "stateStore"]);
    expect(exported.value.stackName).toBe(NAME);
    expect(exported.value.adoptWorker).toBeUndefined();
    // The same state store the app stack reads from service.yaml, so the comparison passes.
    expect(stateStoreProblem(exported.value.stateStore, STORE)).toBeUndefined();
  });

  test("the source has no way to turn adoption on", () => {
    expect(source).toMatch(/adoptWorker: undefined/);
    expect([...source.matchAll(/adoptWorker:\s*(\w+)/g)].map((match) => match[1])).toEqual([
      "undefined",
    ]);
    expect(source).not.toMatch(/\badopt\(|--adopt|readStackSettings/);
  });

  test("it declares no resource, so none goes into env; the Worker is yielded in the stack", () => {
    const code = source.replace(/^\s*(\/\/|\/?\*).*$/gm, "");
    expect(code).not.toMatch(/\benv\s*:/);
    expect(code).not.toMatch(/(const|let)\s+\w+\s*=\s*Cloudflare\.(?!Website\.Vite)\w+/);
    expect(code).toMatch(/const reference = yield\* site;/);
  });
});

describe("infra:plan and infra:apply --stack reference run the adopt guard", () => {
  test("a plain plan is accepted and prints its apply line with the stack flag", async () => {
    const ctx = contextFor([named([NOOP])]);
    expect(await runPlan([], ctx)).toBe(0);
    expect(ctx.output.join("\n")).not.toMatch(/ADOPTS/);
  });

  for (const [label, row] of [
    ["an adopted Worker", ADOPTED],
    ["a create with a deferred adoption", DEFERRED_CREATE],
    ["a replace with a deferred adoption", DEFERRED_REPLACE],
  ]) {
    test(`the plan refuses ${label}`, async () => {
      const ctx = contextFor([named([row])]);
      expect(await stopped(() => runPlan([], ctx))).toMatch(/adopt/);
      expect(ctx.output.join("\n")).not.toMatch(/PLAN CODE/);
    });

    test(`the apply refuses ${label}, even with a code made for that plan, and writes nothing`, async () => {
      const plan = named([row]);
      const ctx = contextFor([plan]);
      expect(await runApply([codeOf(plan)], ctx)).toBe(3);
      expect(ctx.errors.join("\n")).toMatch(/adopt/);
      expect(ctx.log).not.toContain("apply");
    });
  }

  test("an adopted row that is not the Worker is refused as well", async () => {
    const ctx = contextFor([named([WORKER("Cloudflare.Access.Application", "adopted")])]);
    expect(await stopped(() => runPlan([], ctx))).toMatch(/refused whether or not/);
  });
});

describe("the recovery commands the guarded commands print work as written for --stack reference", () => {
  const LOCK = "0123456789abcdef0123456789abcdef";
  const code = codeOf(named([stackPlan([NOOP]).native.resources.Users]));
  const parsed = (argv, parse) => {
    const { stack, rest } = takeStackFlag(argv, root);
    return { key: stack.key, ...parse(rest) };
  };

  test("the stack flag the refusals print is the one the parser takes", () => {
    expect(stackFlagFor(STACKS.reference)).toBe(" --stack reference");
  });

  test("vp run infra:unlock -- <lock id> --stack reference, with or without the separator", () => {
    for (const argv of [
      ["--", LOCK, "--stack", "reference"],
      [LOCK, "--stack", "reference"],
    ]) {
      expect(parsed(argv, parseUnlockArguments)).toEqual({ key: "reference", lockId: LOCK });
    }
  });

  test("vp run infra:apply <code> --stack reference, with or without the separator and --allow-destroy", () => {
    for (const argv of [
      ["--", code, "--stack", "reference"],
      [code, "--stack", "reference"],
    ]) {
      expect(parsed(argv, parseApplyArguments)).toEqual({
        key: "reference",
        code,
        allowDestroy: false,
      });
    }
    expect(parsed([code, "--stack", "reference", "--allow-destroy"], parseApplyArguments)).toEqual({
      key: "reference",
      code,
      allowDestroy: true,
    });
  });
});
