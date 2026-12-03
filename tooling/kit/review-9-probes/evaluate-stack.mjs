// Review probe helper. Runs the program of one alchemy.run.ts for one stage with the baseline-check
// recorders in place of Alchemy and Cloudflare (no account, no network), and prints which state
// store the stack chose and what the program declared, as JSON.
import { pathToFileURL } from "node:url";
import * as Effect from "effect/Effect";
import { current } from "../../../packages/baseline-check/src/stack-evaluator/alchemy-recorder.mjs";
import { recorded } from "../../../packages/baseline-check/src/stack-evaluator/cloudflare-recorder.mjs";

const stack = (await import(pathToFileURL(process.env.BASELINE_CHECK_STACK_FILE).href)).default;
current.stage = process.env.PROBE_STAGE;
let outcome;
try {
  await Effect.runPromise(stack.program);
  outcome = { ok: true, workers: recorded.workers, resources: recorded.resources };
} catch (error) {
  outcome = { ok: false, error: String(error?.message ?? error).split("\n")[0] };
}
process.stdout.write(JSON.stringify({ state: stack.options.state, ...outcome }));
