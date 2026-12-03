// `vp run evals [-- --task <id|slug> --ref <git ref> --runner claude|reference --model <name>]`
//
// Makes a fresh `copier copy` of the kit at --ref (default HEAD), runs each task's setup, hands the
// task to the runner and grades the copy with the task's check.mjs. Writes the results beside the
// kit's own release record (evals/results/<ref>.json and .md) for a full run with the claude runner,
// and under dist/evals/results otherwise. Exit 0 when no task failed (a skipped task is reported, not a failure).
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { KIT_ROOT, resolveRef } from "./lib/copy.mjs";
import { ensureDir, loadTasks, preparePristine, runTask, summaryMarkdown } from "./lib/harness.mjs";

function parseArguments(argv) {
  const options = { tasks: [], ref: "HEAD", runner: "claude", model: "sonnet", keep: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = () => {
      index += 1;
      if (argv[index] === undefined) throw new Error(`${argument} needs a value`);
      return argv[index];
    };
    if (argument === "--") continue;
    else if (argument === "--task") options.tasks.push(...value().split(","));
    else if (argument === "--ref") options.ref = value();
    else if (argument === "--runner") options.runner = value();
    else if (argument === "--model") options.model = value();
    else if (argument === "--keep") options.keep = true;
    else throw new Error(`unknown argument: ${argument}`);
  }
  if (!["claude", "reference", "reference-wrong", "none"].includes(options.runner)) {
    throw new Error(
      `--runner is claude, reference, reference-wrong or none, not ${options.runner}`,
    );
  }
  return options;
}

const options = parseArguments(process.argv.slice(2));
const sha = resolveRef(options.ref);
const slug = /^(HEAD|[0-9a-f]{7,40})$/.test(options.ref)
  ? sha.slice(0, 12)
  : options.ref.replace(/[^A-Za-z0-9._-]+/g, "-");
const startedAt = new Date().toISOString();
const runDir = ensureDir(
  join(KIT_ROOT, "dist", "evals", `${slug}-${startedAt.replace(/[:.]/g, "-")}`),
);
const log = (line) => console.log(`[evals] ${line}`);

const tasks = loadTasks(options.tasks);
log(
  `ref ${options.ref} (${sha}), runner ${options.runner}, ${tasks.length} task(s), run folder ${runDir}`,
);
const { pristine } = preparePristine({ ref: options.ref, runDir, log });

const results = [];
for (const task of tasks) {
  const result = await runTask({
    task,
    pristine,
    sha,
    runDir,
    runner: options.runner,
    model: options.model,
    log,
  });
  results.push(result);
  const detail = result.status === "skip" ? result.reason : (result.failures ?? []).join("; ");
  console.log(
    `${result.status.toUpperCase().padEnd(5)} ${result.id} ${result.slug}${detail ? `  ${detail}` : ""}`,
  );
}

const full = options.tasks.length === 0;
const outDir = ensureDir(
  options.runner === "claude" && full
    ? join(KIT_ROOT, "evals", "results")
    : join(KIT_ROOT, "dist", "evals", "results"),
);
const name = `${slug}${options.runner === "claude" ? "" : `.${options.runner}`}${full ? "" : ".partial"}`;
const record = {
  ref: options.ref,
  sha,
  runner: options.runner,
  model: options.runner === "claude" ? options.model : undefined,
  startedAt,
  full,
  results: results.map(({ dir, ...rest }) => rest),
};
writeFileSync(join(outDir, `${name}.json`), `${JSON.stringify(record, null, 2)}\n`);
writeFileSync(
  join(outDir, `${name}.md`),
  summaryMarkdown({
    ref: options.ref,
    sha,
    runner: options.runner,
    model: options.model,
    results,
    startedAt,
  }),
);
log(`results: ${join(outDir, `${name}.json`)}`);

const passed = results.filter((result) => result.status === "pass").length;
const skipped = results.filter((result) => result.status === "skip").length;
console.log(`${passed} of ${results.length} passed, ${skipped} skipped`);
process.exit(
  results.some((result) => result.status === "fail" || result.status === "error") ? 1 : 0,
);
