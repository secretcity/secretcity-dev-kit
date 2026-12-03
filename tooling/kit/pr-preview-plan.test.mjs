import assert from "node:assert/strict";
import { describe, it } from "vite-plus/test";
import { EXIT, runPlanCheck } from "./pr-preview-plan.mjs";

const row = (name, extra = {}) => ({
  fqn: "Web",
  type: "Cloudflare.Worker",
  action: "create",
  props: { name },
  ...extra,
});

/** An engine that returns a plan of `rows` and records that it was closed. */
function fake(rows, chosenStateStore = { backend: "cloudflare" }) {
  const state = { closed: false, planned: [] };
  return {
    state,
    engine: {
      async plan({ stage }) {
        state.planned.push(stage);
        return {
          stackPlan: { rows },
          stackSettings: { chosenStateStore },
          close: async () => (state.closed = true),
        };
      },
    },
    toDocument: (plan) => ({ resources: plan.rows, actions: [] }),
  };
}

async function check(stage, rows, chosenStateStore) {
  const world = fake(rows, ...(chosenStateStore === undefined ? [] : [chosenStateStore]));
  const lines = { out: [], err: [] };
  const code = await runPlanCheck({
    stage,
    engine: world.engine,
    toDocument: world.toDocument,
    out: (line) => lines.out.push(line),
    err: (line) => lines.err.push(line),
  });
  return { code, ...lines, state: world.state };
}

describe("the plan check", () => {
  it("passes a plan whose every name carries the stage, prints one line per row, and closes the plan", async () => {
    const result = await check("pr-12", [
      row("my-app-pr-12"),
      row("my-app-users-pr-12", { type: "Cloudflare.D1Database" }),
    ]);
    assert.equal(result.code, EXIT.done);
    assert.equal(result.out.length, 3);
    assert.equal(result.state.closed, true);
    assert.deepEqual(result.state.planned, ["pr-12"]);
  });

  it("refuses a plan that touches the state store or a production name (exit 3)", async () => {
    for (const name of [
      "alchemy-state-store",
      "my-app",
      "my-app-users-production",
      "my-app-pr-1",
    ]) {
      const result = await check("pr-12", [row("my-app-pr-12"), row(name)]);
      assert.equal(result.code, EXIT.refused, name);
      assert.match(result.err.join("\n"), /^REFUSED PLAN_TOUCHES_OTHER_NAMES: /);
      assert.equal(result.state.closed, true);
    }
  });

  it("refuses a stack that chose any state store but the preview account's default", async () => {
    for (const chosen of [
      { backend: "local" },
      { backend: "cloudflare", workerName: "prod-state" },
      { backend: "cloudflare", domain: "state.example.com" },
      { backend: "cloudflare", workerName: "alchemy-state-store", domain: "state.example.com" },
      {},
      null,
      "cloudflare",
    ]) {
      const result = await check("pr-12", [row("my-app-pr-12")], chosen);
      assert.equal(result.code, EXIT.storeRefused, JSON.stringify(chosen));
      assert.match(result.err.join("\n"), /^REFUSED STATE_STORE_NOT_PREVIEW_DEFAULT: /);
      assert.equal(result.state.closed, true);
    }
  });

  it("refuses a stack that reports no store choice at all", async () => {
    const world = fake([row("my-app-pr-12")]);
    const engine = {
      plan: async (input) => {
        const handle = await world.engine.plan(input);
        return { ...handle, stackSettings: undefined };
      },
    };
    const err = [];
    const code = await runPlanCheck({
      stage: "pr-12",
      engine,
      toDocument: world.toDocument,
      out: () => {},
      err: (line) => err.push(line),
    });
    assert.equal(code, EXIT.storeRefused);
  });

  it("accepts the default store written out", async () => {
    for (const chosen of [
      { backend: "cloudflare", workerName: "alchemy-state-store" },
      { backend: "cloudflare", workerName: "" },
    ]) {
      const result = await check("pr-12", [row("my-app-pr-12")], chosen);
      assert.equal(result.code, EXIT.done, JSON.stringify(chosen));
    }
  });

  it("refuses an adoption", async () => {
    const result = await check("pr-12", [row("my-app-pr-12", { action: "adopted" })]);
    assert.equal(result.code, EXIT.refused);
  });

  it("does not plan a stage that is not pr-<n>", async () => {
    for (const stage of ["prod", "pr-01", undefined, "pr-1\n"]) {
      const world = fake([]);
      const code = await runPlanCheck({
        stage,
        engine: world.engine,
        toDocument: world.toDocument,
        out: () => {},
        err: () => {},
      });
      assert.equal(code, EXIT.usage);
      assert.deepEqual(world.state.planned, []);
    }
  });

  it("a plan that throws is a failure (exit 1), not a pass", async () => {
    const lines = [];
    const code = await runPlanCheck({
      stage: "pr-12",
      engine: {
        plan: async () => {
          throw new Error("could not plan");
        },
      },
      toDocument: () => ({ resources: [] }),
      out: () => {},
      err: (line) => lines.push(line),
    });
    assert.equal(code, EXIT.failed);
    assert.match(lines[0], /could not plan/);
  });

  it("never prints a property value, only the row's type and name", async () => {
    const secret = "super-secret-binding-value";
    const result = await check("pr-12", [
      row("my-app-pr-12", { props: { name: "my-app-pr-12", env: { KEY: secret } } }),
    ]);
    assert.equal(JSON.stringify(result.out).includes(secret), false);
  });
});
