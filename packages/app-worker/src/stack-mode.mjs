// What Alchemy was asked to do, read once when the stack file starts to load, before the app's own
// code (infra/app.ts) runs. The stack takes its mode (dev or not) and its stage from this snapshot
// and refuses to run if the process environment or the command line is not what the snapshot saw,
// so app code cannot flip a production run into dev mode, or into another stage, by writing to
// `process.env` or `process.argv` while it loads.
//
// Import this module BEFORE ./infra/app.ts: ES modules run in import order, and a test holds that.

/** What the process looked like when this module ran. */
export const loadedMode = Object.freeze({
  isLocalDev: process.env.ALCHEMY_DEV === "true",
  // True only in the child process that baseline-check starts to evaluate the stack: its recorder
  // hook (stack-evaluator/register.mjs) sets this global, and the child's environment carries
  // BASELINE_CHECK_STACK_FILE. Both are needed: a variable alone never counts, and neither does a
  // global alone.
  isEvaluation:
    globalThis[Symbol.for("secretcity.baseline-check.evaluating")] === true &&
    process.env.BASELINE_CHECK_STACK_FILE !== undefined,
  alchemyDev: process.env.ALCHEMY_DEV,
  alchemyStage: process.env.ALCHEMY_STAGE,
  argv: Object.freeze([...process.argv]),
});

/**
 * An empty string when the environment and command line still match `snapshot`, else a sentence
 * saying what changed. `current` is for tests.
 */
export function modeChange(
  snapshot = loadedMode,
  current = { env: process.env, argv: process.argv },
) {
  if (current.env.ALCHEMY_DEV !== snapshot.alchemyDev) {
    return "ALCHEMY_DEV changed after the stack began to load.";
  }
  if (current.env.ALCHEMY_STAGE !== snapshot.alchemyStage) {
    return "ALCHEMY_STAGE changed after the stack began to load.";
  }
  if (
    current.argv.length !== snapshot.argv.length ||
    current.argv.some((argument, index) => argument !== snapshot.argv[index])
  ) {
    return "The command line changed after the stack began to load.";
  }
  return "";
}

/** Throws when {@link modeChange} says something changed. */
export function requireUnchangedMode(snapshot = loadedMode, current) {
  const change = modeChange(snapshot, current);
  if (change !== "") {
    throw new Error(`${change} Code that runs while the stack loads must not change it.`);
  }
}
