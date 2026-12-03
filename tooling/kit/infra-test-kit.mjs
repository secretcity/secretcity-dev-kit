// Fakes for the tests of the guarded commands: a plan shaped like Alchemy's, an engine that records
// what it was asked, and a full context with every outside call replaced. Not used outside tests.
import { makeFakeBucket } from "./fake-bucket.mjs";
import { planCode, planDocument } from "./plan-code.mjs";
import { runApplyEngine } from "./infra-apply.mjs";
import { runDrift, runPlan, stateStoreHash } from "./infra-plan.mjs";
import { parseApplyArguments } from "./infra-guard.mjs";
import { confirmStoreCurrent } from "./state-store.mjs";

export const ACCOUNT = "0123456789abcdef0123456789abcdef";
export const COMMIT = "0123456789abcdef0123456789abcdef01234567";
export const STACK = "demo-app";
export const TOKEN = "t0ken-".padEnd(48, "x");
export const STORE = { backend: "cloudflare", workerName: "alchemy-state-store" };
export const TOOLS = { alchemy: "2.0.0-beta.85", cloudflare: "2.0.0-beta.85" };
export const BUCKET_NAME = "alchemy-state-store-exports";

/** A node of the engine plan, as Alchemy builds it. `props` is left out for a deletion. */
export function node(
  fqn,
  action,
  { type = "Cloudflare.D1Database", props, state, bindings = [], downstream = [], extra = {} } = {},
) {
  const base = {
    resource: { FQN: fqn, Type: type },
    action,
    mode: undefined,
    bindings,
    downstream,
    ...extra,
  };
  if (props !== undefined) base.props = props;
  if (state !== undefined) base.state = state;
  return base;
}

/** A `StackPlan` holding a native plan with these resource nodes (deletions are the ones with action delete/orphaned). */
export function stackPlan(nodes = [], { actions = [], output = null, destroy } = {}) {
  const resources = {};
  const deletions = {};
  for (const entry of nodes) {
    if (entry.action === "delete" || entry.action === "orphaned")
      deletions[entry.resource.FQN] = entry;
    else resources[entry.resource.FQN] = entry;
  }
  const actionNodes = {};
  for (const entry of actions) actionNodes[entry.def.FQN] = entry;
  return {
    stack: { name: STACK, stage: "prod" },
    native: { resources, deletions, actions: actionNodes, actionDeletions: {}, output, destroy },
  };
}

export const NOOP = node("Users", "noop", {
  props: { name: "demo-app-users" },
  state: { instanceId: "i1", status: "created", props: { name: "demo-app-users" } },
});
export const CREATE = node("Users", "create", { props: { name: "demo-app-users" } });
export const DELETE = node("Old", "delete", {
  state: { instanceId: "i2", status: "created", props: { name: "old" } },
});

/** The code `infra:plan` would print for a plan at COMMIT. */
export function codeFor(plan, overrides = {}) {
  return planCode({
    stack: STACK,
    stage: "prod",
    commit: COMMIT,
    account: ACCOUNT,
    stateStore: stateStoreHash(STORE),
    tools: TOOLS,
    plan: planDocument(plan),
    ...overrides,
  });
}

/**
 * An engine that hands out the given plans in order (the last repeats) and records each call in
 * `log`. `applyError` makes the apply throw; `onApply(handle, options)` runs inside the apply.
 */
export function fakeEngine({
  plans,
  log,
  applyError,
  onApply,
  rows = [],
  output = null,
  readError,
  stackSettings = {},
} = {}) {
  let planned = 0;
  return {
    async plan({ stage }) {
      log.push(`plan:${stage}`);
      const plan = plans[Math.min(planned, plans.length - 1)];
      planned += 1;
      const handle = {
        stackPlan: plan,
        // What the stack file reports it read from service.yaml (alchemy.run.ts exports it).
        stackSettings: { stackName: STACK, stateStore: STORE, ...stackSettings },
        stage,
        closed: false,
        close: async () => {
          handle.closed = true;
          log.push("close");
        },
      };
      return handle;
    },
    async apply(handle, options) {
      log.push("apply");
      if (onApply) await onApply(handle, options);
      if (options.signal?.aborted) throw new Error("interrupted");
      if (applyError) throw applyError;
    },
    async readState() {
      log.push("readState");
      if (readError) throw readError;
      return { rows, output };
    },
    async scanDrift() {
      log.push("scanDrift");
      return { resources: [] };
    },
  };
}

const ok = (result) => ({ status: 200, ok: true, body: { success: true, result } });
/** A reader that says the store and the bucket are current and private. */
export const currentReader = () => ({
  async get(path) {
    if (path.includes("/workers/scripts/"))
      return ok({ bindings: [{ name: "ALCHEMY_STATE_STORE_VERSION", text: "8" }] });
    if (path.endsWith("/domains/managed")) return ok({ enabled: false });
    if (path.endsWith("/domains/custom")) return ok({ domains: [] });
    if (path.includes("/r2/buckets/")) return ok({});
    throw new Error(`unexpected read: ${path}`);
  },
});

/** A terminal-less test lets `signals` be driven by hand. */
export function fakeSignals() {
  const handlers = new Map();
  return {
    on: (name, fn) => handlers.set(name, [...(handlers.get(name) ?? []), fn]),
    off: (name, fn) =>
      handlers.set(
        name,
        (handlers.get(name) ?? []).filter((entry) => entry !== fn),
      ),
    emit: (name) => (handlers.get(name) ?? []).forEach((fn) => fn()),
    count: () => [...handlers.values()].reduce((sum, list) => sum + list.length, 0),
  };
}

/**
 * A full context for `runApply` and friends: a fresh clone at COMMIT, a current store and a
 * private bucket, the repository recorded, a typed stage name, and a one-resource plan. Pass
 * `overrides` to change any port. `ctx.log` records the order of the outside calls; `ctx.bucket` is
 * the fake bucket (so tests can read the export, the lock and the record); `ctx.output` collects
 * stdout and `ctx.errors` stderr.
 */
export function makeApplyContext(overrides = {}) {
  const log = [];
  const output = [];
  const errors = [];
  const bucket = overrides.bucket ?? makeFakeBucket();
  const plan = overrides.plan ?? stackPlan([CREATE]);
  const engine =
    overrides.engine ??
    fakeEngine({
      plans: overrides.plans ?? [plan, stackPlan([NOOP])],
      log,
      ...overrides.engineOptions,
    });
  const signals = overrides.signals ?? fakeSignals();
  const ctx = {
    log,
    output,
    errors,
    out: (line) => output.push(line),
    err: (line) => errors.push(line),
    env: { PATH: "/usr/bin", CLOUDFLARE_API_TOKEN: TOKEN, CLOUDFLARE_ACCOUNT_ID: ACCOUNT },
    stdinIsTTY: true,
    stdoutIsTTY: true,
    settings: () => ({
      stack: STACK,
      stackKey: "app",
      folder: ".",
      branch: "main",
      stateStore: STORE,
      repository: "acme/demo-app",
      pinnedAccount: ACCOUNT,
      accountId: ACCOUNT,
      tools: { installed: { ...TOOLS }, catalog: { ...TOOLS } },
    }),
    verifyAccount: async () => undefined,
    storeCheck: async () => ({
      store: "current",
      bucket: "present",
      bucketName: BUCKET_NAME,
      workerName: "alchemy-state-store",
    }),
    recordedRepository: async () => ({
      repository: "acme/demo-app",
      remote: "https://github.com/acme/demo-app",
    }),
    checkoutForApply: (remote) => {
      log.push(`checkout:${remote}`);
      return { commit: COMMIT };
    },
    checkout: () => ({ commit: COMMIT, label: "origin/main" }),
    session: {},
    remoteProblem: () => undefined,
    tempFolder: () => {
      log.push("tempFolder");
      return "/tmp/kit-infra-fake";
    },
    cloneRemote: ({ remote, branch }) => {
      log.push(`clone:${remote}:${branch}`);
      return { commit: COMMIT };
    },
    checkoutNote: () => undefined,
    hasEntry: () => true,
    confirmClone: () => {
      log.push("confirmClone");
    },
    removeFolder: () => {
      log.push("removeFolder");
    },
    installFrozen: async () => {
      log.push("install");
      return true;
    },
    inputs: async () => ({ reasons: [] }),
    // The engine half runs in the same process here; the real command runs it in a fresh child.
    runEngine: async ({ engineCommand, start }) => {
      log.push(`engine:${engineCommand}`);
      ctx.session.commit = start.commit;
      ctx.session.remote = start.remote;
      if (engineCommand === "plan-engine") return runPlan(start.args, ctx);
      if (engineCommand === "drift-engine") return runDrift(start.args, ctx);
      const { code, allowDestroy } = parseApplyArguments(start.args);
      return runApplyEngine({ code, allowDestroy, stage: "prod" }, ctx);
    },
    // The real type is read from the provider (d1-type.test.mjs pins it to this string).
    d1Type: async () => "Cloudflare.D1Database",
    migrations: async () => [],
    confirmStore: async () => {
      log.push("confirmStore");
      return confirmStoreCurrent({
        reader: currentReader(),
        accountId: ACCOUNT,
        stateStore: STORE,
        expectedVersion: 8,
      });
    },
    bucket,
    engine,
    ask: async (question) => {
      log.push("ask");
      return "prod";
    },
    readLock: async () => ({ exists: false }),
    applying: async () => {
      log.push("applying");
    },
    signals,
    exitNow: (code) => log.push(`exit:${code}`),
    clock: () => bucket.time,
    timers: { setInterval: () => 0, clearInterval: () => {} },
    host: "workstation",
    user: "greg",
    pid: 4242,
    ...overrides.ctx,
  };
  return ctx;
}
