// Adopting a 1.x app's Worker: the guarded plan and apply refuse every adoption except the one the
// committed `alchemy.adoptWorker` field names (docs/state.md, "An app deployed with a 1.x kit").
import { describe, expect, test } from "vite-plus/test";
import { Stop } from "./infra-guard.mjs";
import { runApply } from "./infra-apply.mjs";
import { adoptionHeadline, adoptionNote, adoptionProblem } from "./infra-adopt.mjs";
import { runPlan } from "./infra-plan.mjs";
import { planDocument } from "./plan-code.mjs";
import {
  CREATE,
  NOOP,
  STACK,
  codeFor,
  makeApplyContext,
  node,
  stackPlan,
} from "./infra-test-kit.mjs";

const WORKER = (name = STACK) =>
  node("Web", "adopted", {
    type: "Cloudflare.Worker",
    props: { name },
    state: { instanceId: "w1", status: "created", props: { name } },
  });
const OTHER = node("SignIn", "adopted", {
  type: "Cloudflare.Access.Application",
  props: { name: STACK },
  state: { instanceId: "a1", status: "created", props: { name: STACK } },
});
const DATABASE = node("Users", "adopted", {
  props: { name: "demo-app-users" },
  state: { instanceId: "d1", status: "created", props: { name: "demo-app-users" } },
});

const settingsFor = (adoptWorker) => ({ engineOptions: { stackSettings: { adoptWorker } } });
const planWith = (nodes, adoptWorker, extra = {}) =>
  makeApplyContext({
    plans: [stackPlan(nodes), stackPlan([NOOP])],
    ...settingsFor(adoptWorker),
    ...extra,
  });
const stopped = async (run) => {
  try {
    await run();
  } catch (error) {
    if (error instanceof Stop) return error.message;
    throw error;
  }
  return "";
};
const writes = (ctx) => ctx.bucket.calls.filter((call) => ["put", "delete"].includes(call.op));

const DEFERRED = { deferredAdoption: { adopt: true } };
const DEFERRED_WORKER = node("Web", "create", {
  type: "Cloudflare.Worker",
  props: { name: STACK },
  extra: DEFERRED,
});
const DEFERRED_REPLACE = node("Queue", "replace", {
  type: "Cloudflare.Queue",
  props: { name: "q" },
  state: { instanceId: "q1", status: "created", props: { name: "q" } },
  extra: DEFERRED,
});

describe("a takeover the plan cannot show (deferred adoption)", () => {
  const document = (nodes) => planDocument(stackPlan(nodes));
  test("a deferred adoption is part of the plan document, and so of the code", () => {
    expect(document([DEFERRED_WORKER]).resources[0].deferredAdoption).toBe(true);
    expect(document([CREATE]).resources[0]).not.toHaveProperty("deferredAdoption");
    expect(codeFor(stackPlan([DEFERRED_WORKER]))).not.toBe(
      codeFor(
        stackPlan([node("Web", "create", { type: "Cloudflare.Worker", props: { name: STACK } })]),
      ),
    );
  });
  test("a Worker create with a deferred adoption is refused, with the two-step instruction", () => {
    const problem = adoptionProblem({
      document: document([DEFERRED_WORKER]),
      stack: STACK,
      adoptWorker: STACK,
    });
    expect(problem).toMatch(/may adopt something it must not/);
    expect(problem).toMatch(
      /plan and apply WITHOUT alchemy\.adoptWorker.*OwnedBySomeoneElse, which is expected.*split the change/,
    );
  });
  test("a replace with a deferred adoption (an adopted-then-replaced row) is refused", () => {
    const problem = adoptionProblem({
      document: document([DEFERRED_REPLACE]),
      stack: STACK,
      adoptWorker: STACK,
    });
    expect(problem).toMatch(/Cloudflare\.Queue Queue \(replace, may be adopted when applied\)/);
    expect(problem).toMatch(/Only the one Worker named demo-app/);
  });
  test("it is refused beside a clean adopted Worker, and with no field at all", () => {
    expect(
      adoptionProblem({
        document: document([WORKER(), DEFERRED_REPLACE]),
        stack: STACK,
        adoptWorker: STACK,
      }),
    ).toMatch(/may adopt something it must not/);
    expect(
      adoptionProblem({ document: document([DEFERRED_WORKER]), stack: STACK, adoptWorker: "" }),
    ).toMatch(/may adopt something/);
  });
  test("the remove-the-field note is never printed while one exists", () => {
    expect(adoptionNote({ document: document([DEFERRED_WORKER]), adoptWorker: STACK })).toBe("");
    expect(
      adoptionNote({ document: document([DEFERRED_REPLACE, CREATE]), adoptWorker: STACK }),
    ).toBe("");
  });
  test("infra:plan and infra:apply stop on it", async () => {
    const ctx = planWith([DEFERRED_WORKER], STACK);
    expect(await stopped(() => runPlan([], ctx))).toMatch(/may adopt something/);
    expect(ctx.output.join("\n")).not.toContain("PLAN CODE");
    const plan = stackPlan([DEFERRED_REPLACE]);
    const applyCtx = makeApplyContext({ plans: [plan, stackPlan([NOOP])], ...settingsFor(STACK) });
    const exit = await runApply([codeFor(plan)], applyCtx).catch((error) => error.exit);
    expect(exit).toBe(3);
    expect(applyCtx.log).not.toContain("apply");
  });
});

describe("adoptionProblem", () => {
  const document = (nodes) => planDocument(stackPlan(nodes));
  test("nothing adopted is fine, set or not", () => {
    expect(adoptionProblem({ document: document([CREATE]), stack: STACK })).toBe("");
    expect(
      adoptionProblem({ document: document([CREATE]), stack: STACK, adoptWorker: STACK }),
    ).toBe("");
  });
  test("exactly the production Worker, with the field, is allowed", () => {
    expect(
      adoptionProblem({ document: document([WORKER()]), stack: STACK, adoptWorker: STACK }),
    ).toBe("");
  });
  test("a Worker adopted without the field is refused", () => {
    expect(
      adoptionProblem({ document: document([WORKER()]), stack: STACK, adoptWorker: "" }),
    ).toMatch(/alchemy\.adoptWorker is not set/);
  });
  test("a Worker with another name is refused", () => {
    expect(
      adoptionProblem({
        document: document([WORKER("someone-else")]),
        stack: STACK,
        adoptWorker: STACK,
      }),
    ).toMatch(/named exactly demo-app/);
  });
  test("a second adopted row is refused, even a database", () => {
    expect(
      adoptionProblem({
        document: document([WORKER(), DATABASE]),
        stack: STACK,
        adoptWorker: STACK,
      }),
    ).toMatch(/covers only the one Cloudflare\.Worker/);
  });
  test("an adopted row of another kind is refused", () => {
    expect(
      adoptionProblem({ document: document([OTHER]), stack: STACK, adoptWorker: STACK }),
    ).toMatch(/covers only the one Cloudflare\.Worker/);
  });
  test("a field that is not the stack id is refused", () => {
    expect(
      adoptionProblem({ document: document([WORKER()]), stack: STACK, adoptWorker: "x" }),
    ).toMatch(/not the stack id/);
  });
  test("the headline and the note", () => {
    expect(adoptionHeadline(document([WORKER()]))[0]).toMatch(/^ADOPTS Worker demo-app: /);
    expect(adoptionNote({ document: document([CREATE]), adoptWorker: STACK })).toMatch(
      /remove the field by pull request/,
    );
    expect(adoptionNote({ document: document([WORKER()]), adoptWorker: STACK })).toBe("");
    expect(adoptionNote({ document: document([CREATE]), adoptWorker: "" })).toBe("");
  });
});

describe("infra:plan", () => {
  test("a Worker adopted with the field shows the ADOPTS headline and gives a code, writing nothing", async () => {
    const ctx = planWith([WORKER()], STACK);
    expect(await runPlan([], ctx)).toBe(0);
    expect(ctx.output.some((line) => line.startsWith("ADOPTS Worker demo-app: "))).toBe(true);
    expect(ctx.output.some((line) => line.startsWith("~ adopt "))).toBe(true);
    expect(ctx.output.join("\n")).toContain(`PLAN CODE: ${codeFor(stackPlan([WORKER()]))}`);
    expect(writes(ctx)).toEqual([]);
  });
  test("a second adopted row is refused with exit 3 and no code", async () => {
    const ctx = planWith([WORKER(), DATABASE], STACK);
    expect(await stopped(() => runPlan([], ctx))).toMatch(/covers only the one Cloudflare\.Worker/);
    expect(ctx.output.join("\n")).not.toContain("PLAN CODE");
  });
  test("an adopted row of another kind is refused", async () => {
    const ctx = planWith([OTHER], STACK);
    expect(await stopped(() => runPlan([], ctx))).toMatch(/covers only the one Cloudflare\.Worker/);
  });
  test("an adoption with no field is refused", async () => {
    const ctx = planWith([WORKER()], "");
    expect(await stopped(() => runPlan([], ctx))).toMatch(/is not set/);
  });
  test("the field set with no adoption needed prints a note to remove it", async () => {
    const ctx = planWith([CREATE], STACK);
    expect(await runPlan([], ctx)).toBe(0);
    expect(ctx.output.some((line) => /remove the field by pull request/.test(line))).toBe(true);
    expect(ctx.output.join("\n")).toContain("PLAN CODE: ");
  });
});

describe("infra:apply", () => {
  const apply = async (ctx, code) => {
    try {
      const exit = await runApply([code], ctx);
      return { exit, message: ctx.errors.join("\n") };
    } catch (error) {
      if (!(error instanceof Stop)) throw error;
      return { exit: error.exit, message: error.message };
    }
  };
  test("applies the plan that adopts the Worker", async () => {
    const plan = stackPlan([WORKER()]);
    const ctx = makeApplyContext({ plans: [plan, stackPlan([NOOP])], ...settingsFor(STACK) });
    const { exit } = await apply(ctx, codeFor(plan));
    expect(exit).toBe(0);
    expect(ctx.log).toContain("apply");
    expect(ctx.output.some((line) => line.startsWith("ADOPTS Worker demo-app: "))).toBe(true);
  });
  test("a second adopted row stops before any change", async () => {
    const plan = stackPlan([WORKER(), DATABASE]);
    const ctx = makeApplyContext({ plans: [plan, stackPlan([NOOP])], ...settingsFor(STACK) });
    const { exit, message } = await apply(ctx, codeFor(plan));
    expect(exit).toBe(3);
    expect(message).toMatch(/covers only the one Cloudflare\.Worker/);
    expect(ctx.log).not.toContain("apply");
    expect(writes(ctx).filter((call) => (call.key ?? "").startsWith("state/"))).toEqual([]);
  });
  test("an adopted row of another kind stops before any change", async () => {
    const plan = stackPlan([OTHER]);
    const ctx = makeApplyContext({ plans: [plan, stackPlan([NOOP])], ...settingsFor(STACK) });
    const { exit, message } = await apply(ctx, codeFor(plan));
    expect(exit).toBe(3);
    expect(message).toMatch(/covers only the one Cloudflare\.Worker/);
    expect(ctx.log).not.toContain("apply");
  });
  test("the field set with no adoption needed prints the note and carries on", async () => {
    const plan = stackPlan([CREATE]);
    const ctx = makeApplyContext({ plans: [plan, stackPlan([NOOP])], ...settingsFor(STACK) });
    const { exit } = await apply(ctx, codeFor(plan));
    expect(exit).toBe(0);
    expect(ctx.output.some((line) => /remove the field by pull request/.test(line))).toBe(true);
  });
});
