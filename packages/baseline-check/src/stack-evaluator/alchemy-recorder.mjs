// Stands in for `alchemy` while a stack is evaluated. `Stack(name, options, program)` records the
// program; `yield* Stack` gives the stage being evaluated.
import * as Effect from "effect/Effect";

export const current = { stage: "prod" };

const Stack = Object.assign((name, options, program) => ({ name, options, program }), {
  [Symbol.iterator]() {
    return Effect.sync(() => ({ stage: current.stage }))[Symbol.iterator]();
  },
});

export { Stack };

/**
 * `RemovalPolicy.retain(enabled)` and `.destroy(enabled)`: recorded on the resource the policy is
 * piped onto (see REMOVAL_POLICY_KEY in cloudflare-modelled.mjs), so a rule or test can read what
 * the stack says the engine does with the physical object when its declaration goes.
 */
const POLICY = Symbol.for("secretcity.baseline-check.removal-policy");
const decorate = (policy) => (enabled) => (resource) => {
  resource?.[POLICY]?.(enabled === false ? (policy === "retain" ? "destroy" : "retain") : policy);
  return resource;
};
export const RemovalPolicy = {
  retain: (enabled = true) => decorate("retain")(enabled),
  destroy: (enabled = true) => decorate("destroy")(enabled),
};
export const localState = () => ({ local: true });
