// Runs in a child Node (see ../worker-config.ts). Imports the stack, runs its program once per
// stage with the recorders in place, and prints what each stage declared as JSON.
import { pathToFileURL } from "node:url";
import * as Effect from "effect/Effect";
import { current } from "./alchemy-recorder.mjs";
import { recorded } from "./cloudflare-recorder.mjs";

const file = process.env.BASELINE_CHECK_STACK_FILE;
const stages = JSON.parse(process.env.BASELINE_CHECK_STAGES ?? "[]");
const module = await import(pathToFileURL(file).href);
const stack = module.default;
if (typeof stack?.program === "undefined") {
  throw new Error("the default export of alchemy.run.ts is not an Alchemy stack");
}
const result = { name: stack.name, state: stack.options?.state ?? null, stages: {} };
for (const [label, stage] of Object.entries(stages)) {
  current.stage = stage;
  recorded.resources.length = 0;
  recorded.workers.length = 0;
  try {
    await Effect.runPromise(stack.program);
    result.stages[label] = {
      ok: true,
      workers: [...recorded.workers],
      resources: [...recorded.resources],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result.stages[label] = { ok: false, error: message.split("\n")[0] };
  }
}
process.stdout.write(JSON.stringify(result));
