// Runs in a child Node (see ../worker-config.ts). Imports the stack, runs its program once per
// stage with the recorders in place, and prints what each stage declared as JSON.
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as Effect from "effect/Effect";
import { current } from "./alchemy-recorder.mjs";
import { recorded } from "./cloudflare-recorder.mjs";

const evaluatorDirectory = dirname(fileURLToPath(import.meta.url));

/**
 * Where in the stack's own source an error was raised: the first stack frame that is not Node,
 * node_modules or this evaluator, with the source line. A call to a name the recorder does not
 * export fails with a message that does not name it ("is not iterable"); the line does.
 */
function whereInTheStack(error) {
  for (const line of String(error?.stack ?? "").split("\n")) {
    const match = /\(?(file:\/\/[^\s)]+|\/[^\s)]+):(\d+):\d+\)?$/.exec(line.trim());
    if (match === null) continue;
    let path = match[1];
    try {
      if (path.startsWith("file://")) path = fileURLToPath(path);
    } catch {
      continue;
    }
    if (path.includes("/node_modules/") || path.startsWith(evaluatorDirectory)) continue;
    try {
      const source = readFileSync(path, "utf8").split("\n")[Number(match[2]) - 1] ?? "";
      const name = path.split("/").slice(-2).join("/");
      return ` (at ${name}:${match[2]}: ${source.trim().slice(0, 160)})`;
    } catch {
      return "";
    }
  }
  return "";
}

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
  recorded.reset();
  try {
    await Effect.runPromise(stack.program);
    result.stages[label] = {
      ok: true,
      workers: [...recorded.workers],
      resources: [...recorded.resources],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result.stages[label] = {
      ok: false,
      error: message.split("\n")[0] + whereInTheStack(error),
    };
  }
}
process.stdout.write(JSON.stringify(result));
