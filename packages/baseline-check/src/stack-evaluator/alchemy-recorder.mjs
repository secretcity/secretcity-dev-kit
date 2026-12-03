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
/**
 * `adopt(enabled)` (alchemy/AdoptPolicy): recorded on the resource or Worker it is piped onto, as
 * `adopt: true | false`, so a test can read which declarations the stack says may take over an
 * existing object. `enabled` is a boolean or an Effect of one (the stack reads the stage inside it).
 */
const ADOPT = Symbol.for("secretcity.baseline-check.adopt");
export const adopt =
  (enabled = true) =>
  (resource) => {
    resource?.[ADOPT]?.(typeof enabled === "boolean" ? enabled : Effect.runSync(enabled));
    return resource;
  };
export const localState = () => ({ local: true });
