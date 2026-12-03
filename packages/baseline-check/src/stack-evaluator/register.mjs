import { register } from "node:module";
import { pathToFileURL } from "node:url";

// The one mark that says "the checker is evaluating": set here, by the hook the evaluator child
// loads with --import, and read by @secretcity/app-worker/stack-mode. An environment variable alone
// never counts, so a leftover in a person's shell cannot make a real run bind placeholders.
globalThis[Symbol.for("secretcity.baseline-check.evaluating")] = true;

const stackFile = process.env.BASELINE_CHECK_STACK_FILE ?? "";
register("./hooks.mjs", import.meta.url, {
  data: {
    ownEffectFrom: import.meta.url,
    stackUrl: pathToFileURL(stackFile).href,
  },
});
