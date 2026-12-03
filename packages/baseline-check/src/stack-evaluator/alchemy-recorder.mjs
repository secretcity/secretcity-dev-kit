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
export const localState = () => ({ local: true });
