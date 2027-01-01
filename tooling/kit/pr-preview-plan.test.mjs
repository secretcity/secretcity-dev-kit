import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { describe, it } from "vite-plus/test";
import { Queue, Consumer } from "@alchemy.run/cloudflare/Queues";
import { Worker } from "@alchemy.run/cloudflare/Workers";
import { AdoptPolicy } from "alchemy/AdoptPolicy";
import * as Apply from "alchemy/Apply";
import { Stage } from "alchemy/Stage";
import * as Output from "alchemy/Output";
import * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import { Stack } from "alchemy/Stack";
import { inMemoryState } from "alchemy/State";
import * as Layer from "effect/Layer";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { makeEngine } from "./infra-engine.mjs";
import { planDocument } from "./plan-code.mjs";
import { EXIT, runPlanCheck } from "./pr-preview-plan.mjs";

const row = (name, extra = {}) => ({
  fqn: "Web",
  type: "Cloudflare.Worker",
  action: "create",
  props: { name },
  ...extra,
});

/** An engine that returns a plan of `rows` and records that it was closed. */
function fake(rows, chosenStateStore = { backend: "cloudflare" }, native) {
  const state = { closed: false, planned: [] };
  return {
    state,
    engine: {
      async plan({ stage }) {
        state.planned.push(stage);
        return {
          stackPlan: native ? { native } : { rows },
          stackSettings: { chosenStateStore },
          close: async () => (state.closed = true),
        };
      },
    },
    toDocument: native ? planDocument : (plan) => ({ resources: plan.rows, actions: [] }),
  };
}

const account = "a".repeat(32);
const checkNative = (native) => check("pr-12", [], undefined, native, account);

async function checkRemoval(native, patch = {}, store) {
  const world = fake([], store, native);
  const lines = { out: [], err: [] };
  const code = await runPlanCheck({
    stage: "pr-12",
    previewAccountId: account,
    teardown: true,
    stackName: "app",
    engine: {
      async plan(input) {
        assert.deepEqual(input, { stage: "pr-12", previewTeardown: true });
        const handle = await world.engine.plan(input);
        handle.stackPlan.stack = { name: "app", stage: "pr-12", ...patch };
        return handle;
      },
    },
    toDocument: world.toDocument,
    out: (line) => lines.out.push(line),
    err: (line) => lines.err.push(line),
  });
  return { code, ...lines, state: world.state };
}

async function check(stage, rows, chosenStateStore, native, previewAccountId) {
  const world = fake(rows, chosenStateStore, native);
  const lines = { out: [], err: [] };
  const code = await runPlanCheck({
    stage,
    previewAccountId,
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

  it("checks direct creation inputs and refuses incomplete prior state", async () => {
    const resource = { FQN: "C", Type: "Cloudflare.Queues.Consumer" };
    const jobs = { FQN: "Jobs", Type: "Cloudflare.Queues.Queue", LogicalId: "Jobs" };
    const queueId = Output.of(jobs).queueId;
    const props = { queueId, scriptName: "app-pr-12" };
    const target = { resource: jobs, action: "create", props: { name: "jobs-pr-12" } };
    const run = async (fields, expected, prior) => {
      const native = prior
        ? {
            resources: [target],
            deletions: [{ resource, action: "delete", state: { props: fields } }],
          }
        : { resources: [target, { resource, action: "create", props: fields }] };
      const result = await checkNative(native);
      assert.equal(result.code, expected, result.err.join("\n"));
      assert.ok(!JSON.stringify(result).includes("private-value"));
      assert.equal(result.state.closed, true);
    };
    for (const prior of [false, true]) {
      // A deletion needs stored provider attributes, not just plan-time expressions.
      await run(props, prior ? EXIT.refused : EXIT.done, prior);
      for (const patch of [
        { queueId: { $afterApply: true } },
        { queueId: Output.of({ ...jobs }).queueId },
        { queueId: Output.of(jobs).queueName },
        { deadLetterQueue: Output.of(jobs).queueName },
        { deadLetterQueue: "jobs-pr-12" },
        { deadLetterQueue: Output.literal("private-value") },
      ]) {
        await run({ ...props, ...patch }, EXIT.refused, prior);
      }
      for (const key of ["queueId", "scriptName", "deadLetterQueue"]) {
        for (const value of [
          Redacted.make("private-value"),
          Effect.succeed("private-value"),
          123n,
        ]) {
          await run({ ...props, [key]: value }, EXIT.refused, prior);
        }
      }
    }
  });

  it("accepts the SDK's direct references and refuses unrelated outputs before apply", async () => {
    // Alchemy's own planner, with in-memory state and no account or live providers.
    const provider = (resource) =>
      Provider.succeed(resource, { read: () => Effect.succeed(undefined) });
    const spec = { name: "app", stage: "pr-12", resources: {}, bindings: {}, actions: {} };
    const stack = Effect.gen(function* () {
      const jobs = yield* Queue("Jobs", { name: "jobs-pr-12" });
      const dlq = yield* Queue("Dlq", { name: "dlq-pr-12" });
      const web = yield* Worker("Web", {
        name: "app-pr-12",
        main: "worker/index.ts",
        rootDir: ".",
      });
      yield* Consumer("Sink", {
        queueId: jobs.queueId,
        scriptName: web.workerName,
        deadLetterQueue: dlq.queueName,
      });
    });
    const native = await Effect.runPromise(
      Effect.gen(function* () {
        yield* stack.pipe(Effect.provideService(Stack, spec));
        return yield* Plan.make(spec);
      }).pipe(
        Effect.provideService(AdoptPolicy, false),
        Effect.provide(
          Layer.mergeAll(provider(Queue), provider(Worker), provider(Consumer), inMemoryState({})),
        ),
        Effect.scoped,
      ),
    );
    assert.equal((await checkNative(native)).code, EXIT.done);
    const { props } = native.resources.Sink;
    for (const patch of [
      { queueId: props.scriptName },
      { scriptName: props.deadLetterQueue },
      { deadLetterQueue: props.queueId },
    ]) {
      const resources = {
        ...native.resources,
        Sink: { ...native.resources.Sink, props: { ...props, ...patch } },
      };
      assert.equal((await checkNative({ ...native, resources })).code, EXIT.refused);
    }
  });

  it("plans removal only for a matching GitHub or GitLab stage and cannot apply that plan", async () => {
    const entrypoint = fileURLToPath(new URL("./fixtures/empty-stack.mjs", import.meta.url));
    const plan = { stage: "pr-12", previewTeardown: true };
    const engine = (owner, ci = "true") =>
      makeEngine({ entrypoint, env: { CI: ci, KIT_PREVIEW_OWNER: owner } });
    for (const owner of ["github:123#12", "gitlab:456!12"]) {
      const driver = engine(owner);
      const handle = await driver.plan(plan);
      try {
        assert.equal(handle.stackPlan.native.destroy, true);
        assert.equal(handle.stackPlan.stack.name, "empty-app");
        assert.equal(handle.stackPlan.stack.stage, plan.stage);
        await assert.rejects(driver.apply(handle, {}), /Removal plans are read-only/);
      } finally {
        await handle.close();
      }
    }
    for (const owner of ["github:123#112", "gitlab:456!112", "github:123!12", ""]) {
      await assert.rejects(engine(owner).plan(plan), /matching Preview/);
    }
    await assert.rejects(engine("github:123#12", "false").plan(plan), /matching Preview/);
    await assert.rejects(
      engine("github:123#12").plan({ ...plan, stage: "prod" }),
      /matching Preview/,
    );
  });

  it("checks the stored account, names and stack for every Preview removal", async () => {
    const native = {
      destroy: true,
      resources: {},
      deletions: {},
      actions: {},
      actionDeletions: {},
    };
    for (const [key, type, prop, attr] of [
      ["Web", "Cloudflare.Worker", "name", "workerName"],
      ["Users", "Cloudflare.D1Database", "name", "databaseName"],
      ["Cache", "Cloudflare.KV.Namespace", "title", "title"],
      ["Files", "Cloudflare.R2.Bucket", "name", "bucketName"],
      ["Jobs", "Cloudflare.Queues.Queue", "name", "queueName"],
    ]) {
      const name = key.toLowerCase() + "-pr-12";
      native.deletions[key] = {
        action: "delete",
        resource: { FQN: key, Type: type },
        state: {
          fqn: key,
          resourceType: type,
          status: "created",
          props: { [prop]: name },
          attr: { accountId: account, [attr]: name },
        },
      };
    }
    const live = {
      Web: { workerId: "1".repeat(32), routes: [], affinityZoneIds: [] },
      Users: { databaseId: "12345678-abcd-4321-a123-123456789abc" },
      Cache: { namespaceId: "2".repeat(32) },
      Jobs: { queueId: "3".repeat(32) },
      Files: { domains: [], jurisdiction: "default" },
    };
    for (const key of Object.keys(live)) Object.assign(native.deletions[key].state.attr, live[key]);
    const ok = await checkRemoval(native);
    assert.equal(ok.code, EXIT.done, ok.err.join("\n"));
    assert.equal(ok.state.closed, true);
    const failures = [];
    async function expectRefusal(label, mutate) {
      const sample = structuredClone(native);
      mutate(sample.deletions);
      const result = await checkRemoval(sample);
      if (result.code !== EXIT.refused) failures.push(label);
      assert.equal(result.state.closed, true);
    }
    for (const [key, field] of [
      ["Web", "workerId"],
      ["Users", "databaseId"],
      ["Cache", "namespaceId"],
      ["Jobs", "queueId"],
    ]) {
      for (const value of [undefined, "", "dev:local", "malformed"]) {
        await expectRefusal(key + ":" + value, (d) => {
          d[key].state.attr[field] = value;
        });
      }
      await expectRefusal(key + ":duplicate", (d) => {
        const copy = structuredClone(d[key]);
        copy.resource.FQN = copy.state.fqn = "Other";
        const prop = key === "Cache" ? "title" : "name";
        const replacement = "different-pr-12";
        const attrKey = Object.keys(copy.state.attr).find(
          (k) => copy.state.attr[k] === copy.state.props[prop],
        );
        copy.state.props[prop] = copy.state.attr[attrKey] = replacement;
        d.Other = copy;
      });
    }
    for (const [key, value] of Object.entries({
      domain: { name: "example.invalid" },
      routes: [{ id: "nested" }],
      versionOf: "parent",
      previewOf: "parent",
      namespace: "dispatch",
      affinityZoneIds: ["zone"],
      previewId: "child",
      previewName: "child",
      nested: [{ id: "dev:old" }],
    })) {
      await expectRefusal(key, (d) => {
        d.Web.state.attr[key] = value;
      });
    }
    // The older provider put ordinary workers.dev URLs and custom domains in the same list.
    const host = "app-pr-12.example.workers.dev";
    function legacy(domains) {
      const sample = structuredClone(native);
      const { attr, props } = sample.deletions.Web.state;
      attr.workerName = props.name = "app-pr-12";
      attr.domains = domains;
      return checkRemoval(sample);
    }
    for (const domains of [[], [host], ["https://" + host + "/"], [{ hostname: host }]]) {
      const result = await legacy(domains);
      assert.equal(result.code, EXIT.done);
      assert.equal(result.state.closed, true);
    }
    for (const domains of [
      null,
      host,
      [null],
      [{}],
      [{ hostname: 42 }],
      [""],
      ["example.invalid"],
      ["https://example.invalid"],
      [{ hostname: "example.invalid" }],
      [host, "example.invalid"],
      [host + ".invalid"],
      ["app-pr-13.example.workers.dev"],
      ["https://" + host + "@example.invalid"],
      [{ hostname: "https://" + host }],
      [host + "/"],
    ]) {
      const result = await legacy(domains);
      if (result.code !== EXIT.refused) failures.push(JSON.stringify(domains));
      assert.equal(result.state.closed, true);
    }
    await expectRefusal("wrong Worker", (d) => {
      d.Web.state.attr.domains = [host];
    });
    await expectRefusal("legacy domain in props", (d) => {
      d.Web.state.props.domains = [host];
    });
    await expectRefusal("bucket domains", (d) => {
      d.Files.state.attr.domains = [{ name: "example.invalid" }];
    });
    await expectRefusal("bucket location", (d) => {
      d.Files.state.attr.jurisdiction = "eu";
    });
    await expectRefusal("bucket contents", (d) => {
      d.Files.state.props.forceDestroy = true;
    });
    assert.deepEqual(failures, []);

    for (const key of Object.keys(native.deletions)) {
      for (const patch of [{ accountId: "b".repeat(32) }, { accountId: undefined }]) {
        const damaged = structuredClone(native);
        Object.assign(damaged.deletions[key].state.attr, patch);
        const result = await checkRemoval(damaged);
        assert.equal(result.code, EXIT.refused, key);
        assert.equal(result.state.closed, true);
      }
    }
    for (const mutate of [
      (n) => {
        n.destroy = false;
      },
      (n) => {
        n.resources.Other = n.deletions.Web;
      },
      (n) => {
        n.deletions.Web.state.attr.workerName = "elsewhere-pr-12";
      },
      (n) => {
        n.deletions.Users.state.props.name = n.deletions.Users.state.attr.databaseName =
          "users-pr-121";
      },
      (n) => {
        n.deletions.Web.state.propsIncomplete = true;
      },
      (n) => {
        n.deletions.Web.state.status = "replaced";
      },
      (n) => {
        n.deletions.Files.action = "orphaned";
      },
      (n) => {
        n.deletions.Cache.state.fqn = "another";
      },
      (n) => {
        n.deletions.Cache.state.resourceType = "Cloudflare.Worker";
      },
      (n) => {
        n.deletions.Web.state.props.routes = ["example.invalid/*"];
      },
      (n) => {
        n.deletions.Files.state.attr = undefined;
      },
      (n) => {
        n.deletions.Web.state.providerMode = "local";
      },
    ]) {
      const damaged = structuredClone(native);
      mutate(damaged);
      const result = await checkRemoval(damaged);
      assert.equal(result.code, EXIT.refused, String(mutate));
      assert.equal(result.state.closed, true);
    }
    for (const patch of [{ name: "other" }, { stage: "pr-13" }]) {
      assert.equal((await checkRemoval(native, patch)).code, EXIT.refused);
    }
    assert.equal((await checkRemoval(native, {}, { backend: "local" })).code, EXIT.storeRefused);
  });

  it("checks stored queue ownership again on the next push and on removal", async () => {
    // Real planner and persistence. Every provider is in memory and only the fixture is saved.
    const stage = "pr-12";
    const saved = {};
    const queueId = "3".repeat(32);
    const consumerId = "4".repeat(32);
    const provider = (resource) =>
      Provider.succeed(resource, {
        stables: resource === Queue ? ["queueId", "accountId"] : ["accountId"],
        read: ({ output }) => Effect.succeed(output),
        diff: () => Effect.succeed(undefined),
        reconcile: ({ news }) => {
          const attr =
            resource === Queue
              ? { queueId, queueName: news.name }
              : { consumerId, queueId: news.queueId, scriptName: news.scriptName };
          return Effect.succeed({ accountId: account, ...attr });
        },
      });
    async function plan(mode) {
      const spec = { name: "app", stage, resources: {}, bindings: {}, actions: {} };
      const stack = Effect.gen(function* () {
        if (mode === "empty" || mode === "teardown") return;
        const jobs = yield* Queue("Jobs", { name: "jobs-pr-12" });
        if (mode === "remove") return;
        yield* Consumer("Sink", {
          queueId: mode === "literal" ? queueId : jobs.queueId,
          scriptName: "app-pr-12",
          settings: mode === "update" ? { maxRetries: 2 } : undefined,
        });
      });
      return Effect.runPromise(
        Effect.gen(function* () {
          yield* stack.pipe(Effect.provideService(Stack, spec));
          const result = yield* mode === "teardown" ? Plan.destroy(spec) : Plan.make(spec);
          if (mode === "seed") {
            yield* Apply.apply(result).pipe(
              Effect.provideService(Stack, spec),
              Effect.provideService(Stage, stage),
            );
          }
          return result;
        }).pipe(
          Effect.provideService(AdoptPolicy, false),
          Effect.provide(
            Layer.mergeAll(
              provider(Queue),
              provider(Consumer),
              inMemoryState(mode === "seed" ? saved : structuredClone(saved)),
            ),
          ),
          Effect.scoped,
        ),
      );
    }
    await plan("seed");
    const destroy = await plan("teardown");
    const clean = await checkRemoval(destroy);
    assert.equal(clean.code, EXIT.done, clean.err.join("\n"));
    assert.equal(clean.state.closed, true);
    const wrong = await plan("teardown");
    wrong.deletions.Sink.state.attr.queueId = "other";
    assert.equal((await checkRemoval(wrong)).code, EXIT.refused);
    for (const id of [undefined, "", "dev:old", "invalid"]) {
      const n = await plan("teardown");
      n.deletions.Sink.state.attr.consumerId = id;
      assert.equal((await checkRemoval(n)).code, EXIT.refused);
    }
    const missing = await plan("teardown");
    delete missing.deletions.Jobs;
    assert.equal((await checkRemoval(missing)).code, EXIT.refused);
    for (const [mode, action] of [
      ["again", "noop"],
      ["update", "update"],
      ["remove", "delete"],
      ["empty", "delete"],
    ]) {
      const native = await plan(mode);
      const sink = native.resources.Sink ?? native.deletions.Sink;
      assert.equal(sink.action, action);
      assert.equal(sink.state.props.queueId, queueId);
      const result = await checkNative(native);
      assert.equal(result.code, EXIT.done, result.err.join("\n"));
    }
    assert.equal((await checkNative(await plan("literal"))).code, EXIT.refused);
    const removal = await plan("empty");
    assert.equal((await check(stage, [], undefined, removal)).code, EXIT.refused);
    const former = "b".repeat(32);
    for (const { state } of Object.values(removal.deletions)) {
      state.attr.accountId = former;
    }
    const drift = await checkNative(removal);
    assert.equal(drift.code, EXIT.refused);
    assert.ok(!JSON.stringify(drift).includes(former));
    assert.equal(drift.state.closed, true);
    for (const corrupt of [
      ({ Jobs }) => {
        Jobs.state.attr.queueId = "other";
      },
      ({ Jobs }) => {
        Jobs.state.attr.queueName = "other-pr-12";
      },
      ({ Jobs }) => {
        Jobs.state.attr.accountId = "other";
      },
      ({ Jobs }) => {
        Jobs.state.downstream = [];
      },
      ({ Sink }) => {
        Sink.state.attr.queueId = "other";
      },
      ({ Sink }) => {
        Sink.state.attr.scriptName = "other-pr-12";
      },
      ({ Sink }) => {
        Sink.state.attr.deadLetterQueue = "other-pr-12";
      },
      ({ Sink }) => {
        Sink.state.attr = undefined;
      },
      ({ Sink }) => {
        Sink.state.props.queueId = "other";
      },
    ]) {
      const native = await plan("again");
      corrupt(native.resources);
      const result = await checkNative(native);
      assert.equal(result.code, EXIT.refused);
      assert.ok(!result.err.join("").includes(queueId));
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
