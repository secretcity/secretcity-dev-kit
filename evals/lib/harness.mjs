// The harness: load the tasks, make the fresh copy, prepare each task's own clone, run the runner, grade.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { KIT_ROOT, cloneCopy, hasAll, markBase, makePristine, resolveRef } from "./copy.mjs";
import { runners } from "./runners.mjs";
import { cleanEnv, run } from "./sh.mjs";

export const TASKS_DIR = join(KIT_ROOT, "evals", "tasks");

/** Every task: `evals/tasks/<nn>-<slug>/` with task.json, task.md, setup.mjs and check.mjs. */
export function loadTasks(only = []) {
  const all = readdirSync(TASKS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && /^\d\d-/.test(entry.name))
    .map((entry) => {
      const dir = join(TASKS_DIR, entry.name);
      const meta = JSON.parse(readFileSync(join(dir, "task.json"), "utf8"));
      return {
        dir,
        folder: entry.name,
        id: entry.name.slice(0, 2),
        slug: entry.name.slice(3),
        title: meta.title,
        needs: meta.needs ?? [],
        timeoutMinutes: meta.timeoutMinutes ?? 15,
        budgetUsd: meta.budgetUsd ?? 3,
        prompt: readFileSync(join(dir, "task.md"), "utf8").trim(),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
  if (only.length === 0) return all;
  const picked = all.filter((task) =>
    only.some((name) => task.id === name || task.slug === name || task.folder === name),
  );
  const unknown = only.filter(
    (name) => !all.some((task) => task.id === name || task.slug === name || task.folder === name),
  );
  if (unknown.length > 0) throw new Error(`no such task: ${unknown.join(", ")}`);
  return picked;
}

/** Makes the fresh copy for a run. */
export function preparePristine({ ref, runDir, log }) {
  const sha = resolveRef(ref);
  const pristine = join(runDir, "_pristine");
  makePristine({ sha, dest: pristine, log });
  return { sha, pristine };
}

/** The first `needs` entry whose files are missing from the copy, as "needs L2", or undefined. */
export function missingNeed(task, pristine) {
  const missing = task.needs.find((need) => !hasAll(pristine, need.paths));
  return missing ? { label: missing.label, paths: missing.paths } : undefined;
}

/**
 * Runs one task end to end. `runner` is "claude", "reference", "reference-wrong" or "none" (grade the
 * setup state as it is, which is how the graders' negative tests start). Returns the result record.
 */
export async function runTask({
  task,
  pristine,
  sha,
  runDir,
  runner,
  model = "sonnet",
  log = () => {},
}) {
  const started = Date.now();
  const base = { id: task.id, slug: task.slug, title: task.title };
  const need = missingNeed(task, pristine);
  if (need) return { ...base, status: "skip", reason: `needs ${need.label}`, durationMs: 0 };

  const dir = join(runDir, task.folder);
  try {
    cloneCopy(pristine, dir);
    const env = cleanEnv();
    const setup = (await import(pathToFileURL(join(task.dir, "setup.mjs")).href)).default;
    const vars =
      (await setup({ dir, root: KIT_ROOT, sha, runDir, env, folder: task.folder })) ?? {};
    markBase(dir);
    const prompt = task.prompt.replace(/\{\{(\w+)\}\}/g, (_, name) => vars[name] ?? `{{${name}}}`);
    writeFileSync(join(runDir, `${task.folder}.prompt.md`), `${prompt}\n`);

    log(`${task.folder}: ${runner}`);
    let transcript;
    if (runner === "none") transcript = { runner: "none", commands: [], outputs: [], final: "" };
    else if (runner === "claude") {
      transcript = await runners.claude({
        dir,
        prompt,
        model,
        timeoutMs: task.timeoutMinutes * 60_000,
        budgetUsd: task.budgetUsd,
      });
    } else if (runner === "reference" || runner === "reference-wrong") {
      transcript = await runners.reference({
        dir,
        taskDir: task.dir,
        env,
        which: runner === "reference" ? "solution" : "solution-wrong",
      });
      if (!transcript)
        return { ...base, status: "skip", reason: `no ${runner} for this task`, durationMs: 0 };
    } else throw new Error(`unknown runner: ${runner}`);

    const transcriptPath = join(runDir, `${task.folder}.transcript.json`);
    writeFileSync(transcriptPath, JSON.stringify(transcript, null, 2));
    const graded = run("node", [join(task.dir, "check.mjs"), dir, transcriptPath], {
      cwd: dir,
      env,
    });
    const lines = graded.stdout.split("\n").filter((line) => line.startsWith("FAIL "));
    const notes = graded.stdout
      .split("\n")
      .filter((line) => line.startsWith("NOTE "))
      .map((line) => line.slice(5));
    const passed = graded.status === 0;
    return {
      ...base,
      status: passed ? "pass" : "fail",
      failures: passed
        ? []
        : lines.length > 0
          ? lines.map((line) => line.replace(/^FAIL [^:]*: /, ""))
          : [`grader exited ${graded.status}: ${graded.text.trim().slice(-300)}`],
      durationMs: Date.now() - started,
      agentDurationMs: transcript.durationMs,
      costUsd: transcript.costUsd,
      turns: transcript.turns,
      timedOut: transcript.timedOut || undefined,
      notes: notes.length > 0 ? notes : undefined,
      dir,
    };
  } catch (error) {
    return {
      ...base,
      status: "error",
      failures: [String(error?.message ?? error).slice(0, 600)],
      durationMs: Date.now() - started,
    };
  }
}

/** The short markdown summary written beside the JSON. */
export function summaryMarkdown({ ref, sha, runner, model, results, startedAt }) {
  const count = (status) => results.filter((result) => result.status === status).length;
  const lines = [
    `# Agent eval results: ${ref}`,
    "",
    `Commit ${sha}. Runner: ${runner}${runner === "claude" ? ` (${model})` : ""}. Run at ${startedAt}.`,
    "",
    `${count("pass")} passed, ${count("fail") + count("error")} failed, ${count("skip")} skipped, of ${results.length}.`,
    "",
    "| Task | Result | Time | Cost |",
    "| --- | --- | --- | --- |",
  ];
  for (const result of results) {
    const label =
      result.status === "skip"
        ? `skipped: ${result.reason}`
        : result.status === "pass"
          ? "pass"
          : `${result.status}: ${(result.failures ?? []).join("; ")}`;
    const time = result.durationMs ? `${Math.round(result.durationMs / 1000)}s` : "";
    const cost = result.costUsd === undefined ? "" : `$${result.costUsd.toFixed(2)}`;
    lines.push(
      `| ${result.id} ${result.slug} | ${label.replaceAll("|", "/")} | ${time} | ${cost} |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export function ensureDir(path) {
  if (!existsSync(path)) mkdirSync(path, { recursive: true });
  return path;
}
