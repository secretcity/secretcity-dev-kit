// Stands in for `@alchemy.run/cloudflare` while a stack is evaluated. Every resource constructor
// (`D1.Database`, `R2.Bucket`, `Access.Application`, ...) records what it was asked for and gives
// back a plain stand-in. `Website.Vite(id, props)` records the Worker's resolved props.
import * as Effect from "effect/Effect";
import { current } from "./alchemy-recorder.mjs";

/** What each evaluation recorded: resources and Workers, reset before every stage. */
export const recorded = { resources: [], workers: [] };

/** A yieldable that runs `make` each time it is yielded (so each stage declares afresh). */
const lazy = (make) => ({
  [Symbol.iterator]() {
    return Effect.suspend(make)[Symbol.iterator]();
  },
});

const STAND_IN = Symbol.for("baseline-check.stand-in");

/**
 * The physical name a resource asks for: `name`, or `title` (a KV namespace has a title, not a
 * name). Rules compare these names, so a prop that names the resource must be read here.
 */
function physicalName(props) {
  if (typeof props.name === "string") return props.name;
  if (typeof props.title === "string") return props.title;
  return undefined;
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
    return {
      ...lazy(() =>
        Effect.sync(() => {
          recorded.resources.push({ family, kind, id, name: standIn.name, stage: current.stage });
          return standIn;
        }),
      ),
      standIn,
    };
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

/** Replaces stand-ins (and the yieldables that produce them) by plain descriptions. */
function describeBinding(value) {
  const standIn = value?.standIn ?? (value?.[STAND_IN] === true ? value : undefined);
  if (standIn !== undefined) {
    return { resource: standIn.kind, id: standIn.id, name: standIn.name };
  }
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  // A binding written by hand for a resource another stack owns: { type: "d1" | "r2" | "kv" |
  // "queue" | "durable-object", name, id, worker, exportName }.
  if (value !== null && typeof value === "object" && typeof value.type === "string") {
    return { external: true, ...value };
  }
  return null;
}

export const Website = {
  Vite(id, props) {
    return lazy(() =>
      Effect.gen(function* () {
        const resolved = typeof props?.[Symbol.iterator] === "function" ? yield* props : props;
        const env = {};
        for (const [name, value] of Object.entries(resolved.env ?? {})) {
          env[name] = describeBinding(value);
        }
        recorded.workers.push({
          id,
          stage: current.stage,
          name: resolved.name,
          rootDir: resolved.rootDir,
          main: resolved.main,
          compatibilityDate: resolved.compatibility?.date,
          observability: resolved.observability,
          assets: resolved.assets,
          workersDev: resolved.workersDev,
          domain: resolved.domain,
          routes: resolved.routes,
          env,
        });
        return { url: "https://evaluated.invalid" };
      }),
    );
  },
};

export const Worker = (id, props) => Website.Vite(id, props);
export const D1 = family("D1");
export const R2 = family("R2");
export const KV = family("KV");
export const Queue = family("Queue");
export const Queues = family("Queues");
export const Access = family("Access");
export const Hyperdrive = family("Hyperdrive");
export const Vectorize = family("Vectorize");
export const providers = () => ({});
/** Records which state store the stack asked for, so the offline plan can say so. */
export const state = (options) => ({ store: options ?? {} });
