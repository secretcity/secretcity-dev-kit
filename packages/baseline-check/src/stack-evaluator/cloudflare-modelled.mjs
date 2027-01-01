// Stands in for `@alchemy.run/cloudflare` while a stack is evaluated. The resource constructors the
// kit models (`D1.Database`, `R2.Bucket`, `KV.Namespace`, `Queues.Queue`, `Vectorize.Index`,
// `Hyperdrive.Connection`, `Access.*`, `DurableObject`, and the Workers) record what they were asked
// for and give back a stand-in. Every other member of those namespaces, and every other top-level
// name of the package, refuses with an error that names it (see refuse.mjs and
// cloudflare-unmodelled.mjs).
//
// What is recorded is what the stack creates, not only what it yields: a resource is recorded when
// it is constructed inside the program, when it is yielded, and when a Worker binds it. A Worker is
// the exception, as in Alchemy: it is created only when it is yielded or bound, so a Worker that is
// declared and dropped is not recorded. A Worker reached only through another Worker's `env` is
// resolved too, with its own bindings. Each is counted once per stage.
//
// What a Worker may carry in `env` is exactly two things: a stand-in made here (a modelled resource,
// a ref to a resource another stack owns, a Durable Object, a Worker) or plain data (text, numbers,
// booleans, null, and arrays and plain objects of these), checked deeply against one snapshot.
// Anything else, including a hand-written object shaped like a binding, is an error that names the
// binding. Alchemy classifies a binding by its `Type` or `kind`, never by a `type` field, so such an
// object would be uploaded as JSON text and not as the resource it describes.
//
// The checker guards against mistakes and shapes it does not model. It does not guard against a
// stack written to deceive it: that stack can detect the evaluator. The boundaries that hold are the
// separate Preview account, the Preview token and the guarded apply.
import { createHash } from "node:crypto";
import { types } from "node:util";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { current } from "./alchemy-recorder.mjs";
import { refuse } from "./refuse.mjs";

/** The stage's own record: resources, Workers, and what was already counted this stage. */
const counted = {
  resources: new Set(),
  audiences: new Set(),
  workers: new Map(),
  resolving: new Set(),
};

/** What each evaluation recorded: resources and Workers, reset before every stage. */
export const recorded = {
  resources: [],
  workers: [],
  /** Empties the record and the memo; called before every stage. */
  reset() {
    this.resources.length = 0;
    this.workers.length = 0;
    counted.resources.clear();
    counted.audiences.clear();
    counted.workers.clear();
    counted.resolving.clear();
  },
};

/** Everything this module made: yieldables and stand-ins map to their stand-in; Workers to theirs. */
const standIns = new WeakMap();
const workerDeclarations = new WeakMap();

/** The namespaces and the members of each that are modelled (the generator and its test read it). */
export const modelledMembers = {
  D1: ["Database"],
  R2: ["Bucket"],
  KV: ["Namespace"],
  Queues: ["Queue"],
  Vectorize: ["Index"],
  Hyperdrive: ["Connection"],
  Website: ["Vite"],
};

/** A yieldable that runs `make` each time it is yielded (so each stage declares afresh). */
const lazy = (make) => ({
  [Symbol.iterator]() {
    return Effect.suspend(make)[Symbol.iterator]();
  },
});

/**
 * The physical name a resource asks for: `name`, or `title` (a KV namespace has a title, not a
 * name). Rules compare these names, so a prop that names the resource must be read here.
 */
function physicalName(props) {
  if (typeof props?.name === "string") return props.name;
  if (typeof props?.title === "string") return props.title;
  return undefined;
}

/** Records a stand-in once for the stage being evaluated. */
function record(standIn) {
  if (counted.resources.has(standIn)) return;
  counted.resources.add(standIn);
  if (standIn.family === "Access" && standIn.kind === "Application")
    counted.audiences.add(standIn.aud);
  const entry = {
    family: standIn.family,
    kind: standIn.kind,
    id: standIn.id,
    name: standIn.name,
    stage: current.stage,
  };
  entries.set(standIn, entry);
  recorded.resources.push(entry);
}

/** The recorded entry of each stand-in, so a removal policy applied later can be written to it. */
const entries = new WeakMap();

/** The key the alchemy recorder's `RemovalPolicy.retain()` / `.destroy()` use to reach an entry. */
export const REMOVAL_POLICY_KEY = Symbol.for("secretcity.baseline-check.removal-policy");
/** The key the alchemy recorder's `adopt(...)` uses to reach a declaration. */
export const ADOPT_KEY = Symbol.for("secretcity.baseline-check.adopt");

function declare(family, kind) {
  const construct = (id, props = {}) => {
    const standIn = {
      family,
      kind,
      id,
      name: physicalName(props),
      // A stable, audience-shaped fixture per stage and declaration. A copied placeholder
      // should not pass, and repeated evaluations must give the same snapshot.
      aud:
        family === "Access" && kind === "Application"
          ? createHash("sha256")
              .update(
                JSON.stringify([
                  current.stage,
                  typeof id === "string" ? id : null,
                  counted.audiences.size,
                ]),
              )
              .digest("hex")
          : "a".repeat(64),
    };
    // Constructed inside the program: created, whether or not it is yielded or bound.
    record(standIn);
    const yieldable = lazy(() =>
      Effect.sync(() => {
        record(standIn);
        return standIn;
      }),
    );
    const made = {
      [Symbol.iterator]: yieldable[Symbol.iterator],
      // Alchemy's resources are Effects, so `.pipe(RemovalPolicy.retain())` works on them.
      pipe: (...steps) => steps.reduce((value, step) => step(value), made),
      [REMOVAL_POLICY_KEY]: (policy) => {
        const entry = entries.get(standIn);
        if (entry !== undefined) entry.removalPolicy = policy;
      },
      [ADOPT_KEY]: (value) => {
        const entry = entries.get(standIn);
        if (entry !== undefined) entry.adopt = value;
      },
    };
    standIns.set(made, standIn);
    standIns.set(standIn, standIn);
    return made;
  };
  // `Resource.ref(id, { stack, stage })`: a resource another stack owns. An Effect that gives the
  // reference. It is not created by this stack, so it is not recorded; binding it is judged against
  // service.yaml `alchemy.external` (BL-602).
  construct.ref = (id, options = {}) =>
    Effect.sync(() => {
      const reference = {
        family,
        kind,
        id,
        ref: true,
        stack: typeof options?.stack === "string" ? options.stack : undefined,
        stage: typeof options?.stage === "string" ? options.stage : undefined,
      };
      standIns.set(reference, reference);
      return reference;
    });
  return construct;
}

/**
 * A namespace of the package: the modelled members, and for every other member a refusing stand-in
 * that names `<Family>.<Member>`. `anyMember` models every member (the Access family).
 */
function namespace(familyName, members, anyMember = false) {
  return new Proxy(
    {},
    {
      get: (_target, member) => {
        if (typeof member !== "string") return undefined;
        if (members.includes(member) || anyMember) return declare(familyName, member);
        return refuse(`${familyName}.${member}`);
      },
    },
  );
}

/** The kinds a Worker can bind that the evaluator knows how to read (see worker-config.ts). */
const BINDABLE_KINDS = new Set([
  "Database",
  "Bucket",
  "Namespace",
  "Queue",
  "Index",
  "Connection",
  "DurableObject",
]);

/** The kinds a ref may name: the ones BL-602 judges against service.yaml `alchemy.external`. */
const REF_KINDS = new Set(["Database", "Bucket", "Namespace", "Queue"]);

const MAXIMUM_DEPTH = 8;

/**
 * Reads plain data once into a fresh snapshot: text, finite numbers, booleans, null, and arrays and
 * plain objects of these. Refuses a Proxy, a prototype other than Object.prototype, null or
 * Array.prototype, a symbol key, a key that is not enumerable, an accessor, a `Type` or `kind` key
 * at any depth (real Alchemy classifies a binding by them), a hole in an array, and too much depth.
 * Throws a message that names `path`.
 */
function plainData(path, value, depth = 0) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (Number.isFinite(value)) return value;
    throw new Error(`binding ${path} is a number that is not finite`);
  }
  if (typeof value !== "object") {
    throw new Error(`binding ${path} is a ${typeof value}, not plain data`);
  }
  if (depth >= MAXIMUM_DEPTH) {
    throw new Error(`binding ${path} is nested more than ${MAXIMUM_DEPTH} levels deep`);
  }
  if (types.isProxy(value)) throw new Error(`binding ${path} is a Proxy, not plain data`);
  if (Redacted.isRedacted(value)) {
    throw new Error(
      `binding ${path} holds a Redacted below the top level: a Redacted is accepted only as a whole binding (env: { NAME: secret })`,
    );
  }
  const prototype = Object.getPrototypeOf(value);
  const isArray = Array.isArray(value);
  if (
    isArray ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null
  ) {
    throw new Error(`binding ${path} has a prototype that is not Object.prototype or null`);
  }
  const keys = Reflect.ownKeys(value);
  const copy = isArray ? [] : {};
  let indices = 0;
  for (const key of keys) {
    if (typeof key === "symbol") throw new Error(`binding ${path} has a symbol key`);
    const descriptor = Reflect.getOwnPropertyDescriptor(value, key);
    if (isArray && key === "length") continue;
    if (descriptor === undefined || !descriptor.enumerable) {
      throw new Error(`binding ${path} has a key (${key}) that is not enumerable`);
    }
    if (!Object.hasOwn(descriptor, "value")) {
      throw new Error(`binding ${path} has an accessor (${key}), not a plain value`);
    }
    // Alchemy reads `Type` and `kind` only at the top level of a binding, so a nested settings object
    // may carry a `kind` key. `__proto__` is never honest data.
    if (key === "__proto__") throw new Error(`binding ${path} has a __proto__ key`);
    if (depth === 0 && !isArray && (key === "Type" || key === "kind")) {
      throw new Error(
        `binding ${path} carries a ${key} key, which Alchemy reads as a resource marker`,
      );
    }
    indices += 1;
    const entry = plainData(`${path}.${key}`, descriptor.value, depth + 1);
    if (isArray) copy[key] = entry;
    else
      Object.defineProperty(copy, key, {
        value: entry,
        enumerable: true,
        writable: true,
        configurable: true,
      });
  }
  if (isArray && indices !== value.length) {
    throw new Error(`binding ${path} is an array with holes`);
  }
  return copy;
}

/**
 * Reads an `env` object once: the same checks as {@link plainData} on the object itself (not on the
 * values, which may be stand-ins), returned as `[name, value]` pairs taken from the descriptors.
 */
function envEntries(owner, env) {
  if (env === undefined) return [];
  const path = `${owner} env`;
  if (env === null || typeof env !== "object") throw new Error(`${path} is not an object`);
  if (types.isProxy(env)) throw new Error(`${path} is a Proxy, not a plain object`);
  const prototype = Object.getPrototypeOf(env);
  if (Array.isArray(env) || (prototype !== Object.prototype && prototype !== null)) {
    const inherited = [];
    for (const key in env) if (!Object.hasOwn(env, key)) inherited.push(key);
    throw new Error(
      `${path} is not a plain object (its prototype is not Object.prototype or null)${inherited.length > 0 ? `; it inherits ${inherited.join(", ")}` : ""}`,
    );
  }
  const entries = [];
  for (const key of Reflect.ownKeys(env)) {
    if (typeof key === "symbol") throw new Error(`${path} has a symbol key`);
    const descriptor = Reflect.getOwnPropertyDescriptor(env, key);
    if (descriptor === undefined || !descriptor.enumerable) {
      throw new Error(`${path} has a key (${key}) that is not enumerable`);
    }
    if (!Object.hasOwn(descriptor, "value")) {
      throw new Error(`binding ${key} of ${owner} is an accessor, not a plain value`);
    }
    if (key === "Type" || key === "kind") {
      throw new Error(`${path} has a ${key} key, which Alchemy reads as a resource marker`);
    }
    entries.push([key, descriptor.value]);
  }
  return entries;
}

/**
 * Describes one `env` value: a stand-in made here, or plain data. An Effect so a Worker bound into
 * another Worker's env is resolved, and recorded, here. Throws for anything else, naming it.
 */
function* describeBinding(name, value) {
  if (value === undefined || value === null) return null;
  const declaration = typeof value === "object" ? workerDeclarations.get(value) : undefined;
  if (declaration !== undefined) {
    if (counted.resolving.has(value)) {
      throw new Error(
        `binding ${name} is Worker "${declaration.id}", which is already being resolved: a Worker cannot bind itself, directly or through another Worker`,
      );
    }
    // Alchemy yields a bound Worker: it is created, with its own bindings.
    const resolved = yield* value;
    return { resource: "Worker", id: declaration.id, name: resolved.name };
  }
  const standIn = typeof value === "object" ? standIns.get(value) : undefined;
  if (standIn !== undefined) {
    if (!BINDABLE_KINDS.has(standIn.kind)) {
      throw new Error(
        `binding ${name} is ${standIn.family}.${standIn.kind} "${standIn.id}", a resource kind the checker cannot classify`,
      );
    }
    if (standIn.ref === true) {
      if (!REF_KINDS.has(standIn.kind)) {
        throw new Error(
          `binding ${name} is a ref to ${standIn.family}.${standIn.kind} "${standIn.id}", which the checker cannot judge`,
        );
      }
      return {
        resource: standIn.kind,
        ref: true,
        id: standIn.id,
        stack: standIn.stack ?? null,
        // With no stage Alchemy reads the current one.
        stage: standIn.stage ?? current.stage,
      };
    }
    // Bound, so created with the Worker, though the stack never yields it.
    record(standIn);
    return {
      resource: standIn.kind,
      id: standIn.id,
      name: standIn.name,
      className: standIn.className,
      scriptName: standIn.scriptName,
    };
  }
  // A secret (`Config.Redacted`, `Redacted.make`): Alchemy binds it as secret_text. Its value is
  // never read here. A Proxy is not asked (it could answer for anything).
  if (typeof value === "object" && !types.isProxy(value) && Redacted.isRedacted(value)) {
    return { secret: true };
  }
  if (Effect.isEffect(value)) {
    throw new Error(
      `binding ${name} is an Effect, not a value: bind it with yield* (for example yield* Cloudflare.R2.Bucket.ref(...))`,
    );
  }
  return { data: plainData(name, value) };
}

/** `Cloudflare.DurableObject(name, props)`: a class the Worker exports, bound by its name. */
export function DurableObject(name, props = {}) {
  const scriptName = typeof props?.scriptName === "string" ? props.scriptName : undefined;
  if (props?.scriptName !== undefined && scriptName === undefined) {
    throw new Error(`Cloudflare.DurableObject "${name}" has a scriptName that is not text`);
  }
  // A class, not a named resource: it has a class name and no physical name to judge.
  const standIn = {
    family: "DurableObject",
    kind: "DurableObject",
    id: name,
    className: name,
    scriptName,
  };
  standIns.set(standIn, standIn);
  return standIn;
}

/** A Worker declaration: resolved (once per stage) when it is yielded or bound. */
function declareWorker(id, props) {
  const worker = {
    [Symbol.iterator]() {
      return Effect.suspend(() => resolve())[Symbol.iterator]();
    },
    // Alchemy's resources are Effects, so `.pipe(adopt(...))` works on a Worker too.
    pipe: (...steps) => steps.reduce((value, step) => step(value), worker),
    [ADOPT_KEY]: (value) => {
      worker.adopt = value;
    },
  };
  workerDeclarations.set(worker, { id });
  const resolve = () =>
    Effect.gen(function* () {
      const already = counted.workers.get(worker);
      if (already !== undefined) return already;
      // Marked before its props and env are read, so a Worker that binds itself (directly or
      // through another Worker) is refused instead of looping.
      counted.resolving.add(worker);
      const resolvedProps = typeof props?.[Symbol.iterator] === "function" ? yield* props : props;
      const env = {};
      for (const [name, value] of envEntries(`Worker "${id}"`, resolvedProps?.env)) {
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
        workersDev: resolvedProps.workersDev,
        domain: resolvedProps.domain,
        routes: resolvedProps.routes,
        env,
        bindsAccessAudience: counted.audiences.has(env.ACCESS_AUD?.data),
        ...(worker.adopt === undefined ? {} : { adopt: worker.adopt }),
      });
      return result;
    });
  return worker;
}

export const Website = new Proxy(
  {},
  {
    get: (_target, member) => {
      if (typeof member !== "string") return undefined;
      return member === "Vite" ? declareWorker : refuse(`Website.${member}`);
    },
  },
);

export const Worker = declareWorker;
export const D1 = namespace("D1", modelledMembers.D1);
export const R2 = namespace("R2", modelledMembers.R2);
export const KV = namespace("KV", modelledMembers.KV);
export const Queues = namespace("Queues", modelledMembers.Queues);
export const Vectorize = namespace("Vectorize", modelledMembers.Vectorize);
export const Hyperdrive = namespace("Hyperdrive", modelledMembers.Hyperdrive);
export const Access = namespace("Access", [], true);
export const providers = () => ({});
/** Records which state store the stack asked for, so the offline plan can say so. */
export const state = (options) => ({ store: options ?? {} });
