// `vp run evals [-- --task <id|slug> --ref <git ref> --runner claude|reference --model <name> --run-root <dir> --auth env|keychain]`
//
// Makes a fresh `copier copy` of the kit at --ref (default HEAD), runs each task's setup, hands the
// task to the runner and grades the copy with the task's check.mjs. The runs live outside the kit tree, in
// --run-root (default ~/secretcity/_work/scratch/<date>-evals), so an agent in a copy cannot walk up into the
// graders. Writes the results beside the kit's own release record (evals/results/<ref>.json and .md) for a
// full run with the claude runner, and under <run-root>/results otherwise. Exit 0 when no task failed (a skipped
// task is reported, not a failure; a task whose starting point was broken is SETUP_FAILED and does fail the run).
import { join, resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { requireAuth } from "./lib/confine.mjs";
import { KIT_ROOT, resolveRef } from "./lib/copy.mjs";
import {
  defaultRunRoot,
  ensureDir,
  loadTasks,
  preparePristine,
  runTask,
  summaryMarkdown,
} from "./lib/harness.mjs";

function parseArguments(argv) {
  const options = {
    tasks: [],
    ref: "HEAD",
    runner: "claude",
    model: "sonnet",
    keep: false,
    runRoot: defaultRunRoot(),
    auth: "env",
  };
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
    else if (argument === "--run-root") options.runRoot = resolve(value());
    else if (argument === "--auth") options.auth = value();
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
// Refuse before any copy or task when the real runner has no login to use.
if (options.runner === "claude") {
  try {
    requireAuth({ auth: options.auth });
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
const sha = resolveRef(options.ref);
const slug = /^(HEAD|[0-9a-f]{7,40})$/.test(options.ref)
  ? sha.slice(0, 12)
  : options.ref.replace(/[^A-Za-z0-9._-]+/g, "-");
const startedAt = new Date().toISOString();
const runDir = ensureDir(join(options.runRoot, `${slug}-${startedAt.replace(/[:.]/g, "-")}`));
if (resolve(runDir).startsWith(resolve(KIT_ROOT))) {
  throw new Error(
    "--run-root must be outside the kit tree: an agent could reach the graders from there",
  );
}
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
    auth: options.auth,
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
    : join(options.runRoot, "results"),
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
  results.some((result) => ["fail", "error", "setup_failed"].includes(result.status)) ? 1 : 0,
);
