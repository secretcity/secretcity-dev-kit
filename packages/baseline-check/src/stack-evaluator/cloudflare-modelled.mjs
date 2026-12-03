// Stands in for `@alchemy.run/cloudflare` while a stack is evaluated. Every resource constructor
// (`D1.Database`, `R2.Bucket`, `Access.Application`, ...) records what it was asked for and gives
// back a plain stand-in. A Worker (`Website.Vite`, `Worker`) records its resolved props.
//
// What is recorded is what the stack creates, not only what it yields: a resource is recorded when
// it is constructed inside the program, when it is yielded, and when a Worker binds it (Alchemy
// yields a yieldable binding, so a Worker or bucket that is only bound is still created). A Worker
// reached only through another Worker's `env` is resolved too, with its own bindings. Each is
// counted once per stage, however many times it is yielded or bound.
//
// The recorder fails closed: a bound value it cannot classify is an error that names it, never a
// silent `null`.
import * as Effect from "effect/Effect";
import { current } from "./alchemy-recorder.mjs";

/** The stage's own record: resources, Workers, and what was already counted this stage. */
const counted = { resources: new Set(), workers: new Map(), resolving: new Set() };

/** What each evaluation recorded: resources and Workers, reset before every stage. */
export const recorded = {
  resources: [],
  workers: [],
  /** Empties the record and the memo; called before every stage. */
  reset() {
    this.resources.length = 0;
    this.workers.length = 0;
    counted.resources.clear();
    counted.workers.clear();
    counted.resolving.clear();
  },
};

/** A yieldable that runs `make` each time it is yielded (so each stage declares afresh). */
const lazy = (make) => ({
  [Symbol.iterator]() {
    return Effect.suspend(make)[Symbol.iterator]();
  },
});

const STAND_IN = Symbol.for("baseline-check.stand-in");
const WORKER = Symbol.for("baseline-check.worker");

/**
 * The physical name a resource asks for: `name`, or `title` (a KV namespace has a title, not a
 * name). Rules compare these names, so a prop that names the resource must be read here.
 */
function physicalName(props) {
  if (typeof props.name === "string") return props.name;
  if (typeof props.title === "string") return props.title;
  return undefined;
}

/** Records a stand-in once for the stage being evaluated. */
function record(standIn) {
  if (counted.resources.has(standIn)) return;
  counted.resources.add(standIn);
  recorded.resources.push({
    family: standIn.family,
    kind: standIn.kind,
    id: standIn.id,
    name: standIn.name,
    stage: current.stage,
  });
}

function declare(family, kind) {
  return (id, props = {}) => {
    const standIn = {
      [STAND_IN]: true,
      family,
      kind,
      id,
      name: physicalName(props),
      aud: "a".repeat(64),
    };
    // Constructed inside the program: created, whether or not it is yielded or bound.
    record(standIn);
    const yieldable = lazy(() =>
      Effect.sync(() => {
        record(standIn);
        return standIn;
      }),
    );
    return { [Symbol.iterator]: yieldable[Symbol.iterator], standIn };
  };
}

const family = (familyName) =>
  new Proxy(
    {},
    {
      get: (_target, member) =>
        typeof member === "string" ? declare(familyName, member) : undefined,
    },
  );

/** The kinds a Worker can bind that the evaluator knows how to read (see worker-config.ts). */
const BINDABLE_KINDS = new Set([
  "Database",
  "Bucket",
  "Namespace",
  "Queue",
  "Index",
  "Connection",
  "Worker",
]);

const describeValue = (value) => {
  try {
    return JSON.stringify(value, (_key, inner) =>
      typeof inner === "function" ? "[function]" : inner,
    );
  } catch {
    return String(value);
  }
};

/** The keys each hand-written binding type may carry (besides `type`). */
const HAND_WRITTEN = {
  d1: ["name", "id"],
  r2: ["name"],
  kv: ["id", "name"],
  queue: ["name"],
  "durable-object": ["worker", "exportName"],
  "durable-object-class": ["exportName"],
};

function isHandWritten(value) {
  if (typeof value !== "object" || Array.isArray(value) || typeof value.type !== "string") {
    return false;
  }
  const allowed = HAND_WRITTEN[value.type];
  if (allowed === undefined || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.keys(value).every(
    (key) => key === "type" || (allowed.includes(key) && typeof value[key] === "string"),
  );
}

/**
 * Replaces stand-ins (and the yieldables that produce them) by plain descriptions. An Effect so a
 * Worker bound into another Worker's env is resolved, and recorded, here. Throws for anything it
 * cannot classify, naming it.
 */
function* describeBinding(name, value) {
  if (value === undefined || value === null) return null;
  if (value?.[WORKER] === true) {
    if (counted.resolving.has(value)) {
      throw new Error(
        `binding ${name} is Worker "${value.id}", which is already being resolved: a Worker cannot bind itself, directly or through another Worker`,
      );
    }
    // Alchemy yields a bound Worker: it is created, with its own bindings.
    const resolved = yield* value;
    return { resource: "Worker", id: value.id, name: resolved.name };
  }
  const standIn = value?.standIn ?? (value?.[STAND_IN] === true ? value : undefined);
  if (standIn !== undefined) {
    if (!BINDABLE_KINDS.has(standIn.kind)) {
      throw new Error(
        `binding ${name} is ${standIn.family}.${standIn.kind} "${standIn.id}", a resource kind the checker cannot classify`,
      );
    }
    // Bound, so created with the Worker, though the stack never yields it.
    record(standIn);
    return { resource: standIn.kind, id: standIn.id, name: standIn.name };
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  // A binding written by hand for a resource another stack owns. Only the known types, with only
  // that type's known keys, are accepted; anything else (an Alchemy `Type` or `kind` marker, a
  // lookalike `type`, an extra key) is refused rather than passed on unread.
  if (isHandWritten(value)) return { external: true, ...value };
  throw new Error(
    `binding ${name} is a value the checker cannot classify: ${describeValue(value).slice(0, 120)}`,
  );
}

/** A Worker declaration: resolved (once per stage) when it is yielded or bound. */
function declareWorker(id, props) {
  const worker = {
    [WORKER]: true,
    id,
    [Symbol.iterator]() {
      return Effect.suspend(() => resolve())[Symbol.iterator]();
    },
  };
  const resolve = () =>
    Effect.gen(function* () {
      const already = counted.workers.get(worker);
      if (already !== undefined) return already;
      // Marked before its props and env are read, so a Worker that binds itself (directly or
      // through another Worker) is refused instead of looping.
      counted.resolving.add(worker);
      const resolvedProps = typeof props?.[Symbol.iterator] === "function" ? yield* props : props;
      const env = {};
      for (const [name, value] of Object.entries(resolvedProps.env ?? {})) {
        env[name] = yield* describeBinding(name, value);
      }
      const result = { name: resolvedProps.name, url: "https://evaluated.invalid" };
      counted.resolving.delete(worker);
      counted.workers.set(worker, result);
      recorded.workers.push({
        id,
        stage: current.stage,
        name: resolvedProps.name,
        rootDir: resolvedProps.rootDir,
        main: resolvedProps.main,
        compatibilityDate: resolvedProps.compatibility?.date,
        observability: resolvedProps.observability,
        assets: resolvedProps.assets,
        env,
      });
      return result;
    });
  return worker;
}

export const Website = {
  Vite: declareWorker,
};

export const Worker = declareWorker;
export const D1 = family("D1");
export const R2 = family("R2");
export const KV = family("KV");
export const Queue = family("Queue");
export const Queues = family("Queues");
export const Access = family("Access");
export const Hyperdrive = family("Hyperdrive");
export const Vectorize = family("Vectorize");
export const providers = () => ({});
export const state = () => ({});
