// The harness: load the tasks, make the fresh copy, prepare each task's own clone, run the runner, grade.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { changedHashes, hashTree } from "./confine.mjs";
import {
  KIT_ROOT,
  cloneCopy,
  gitTampering,
  hasAll,
  markBase,
  makePristine,
  resolveRef,
  snapshotGit,
} from "./copy.mjs";
import { graderEnv, graderSandboxAvailable, inGraderSandbox } from "./grader-sandbox.mjs";
import { runners } from "./runners.mjs";
import { RELEASE_CHANGES } from "./kit-release.mjs";
import { cleanEnv, git, run, vp } from "./sh.mjs";

export const TASKS_DIR = join(KIT_ROOT, "evals", "tasks");

/** Where runs live by default: outside the kit tree, so an agent in a copy cannot reach the graders by walking up. */
export function defaultRunRoot(now = new Date()) {
  if (process.env.EVALS_RUN_ROOT) return process.env.EVALS_RUN_ROOT;
  const pad = (number) => String(number).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return join(homedir(), "secretcity", "_work", "scratch", `${date}-evals`);
}

/** The kit's own files a grader loads or runs: every file of the eval suite (graders, setups, answer keys, helpers). */
export const GRADER_ROOTS = [join(KIT_ROOT, "evals")];

/**
 * The files in the working copy a grader runs or relies on (the baseline checker, the kit's tooling, the root
 * scripts and configuration). Hashed too, so an agent cannot make a check pass by changing the check.
 */
export const COPY_GRADER_PATHS = [
  "packages/baseline-check",
  "tooling",
  "package.json",
  "pnpm-workspace.yaml",
  "vite.config.ts",
  "apps/web/package.json",
  "apps/web/vite.config.ts",
  // What the type check and the package manager read: an agent could loosen either to make a check pass.
  "tsconfig.json",
  "apps/web/tsconfig.json",
  "apps/web/worker/tsconfig.json",
  ".npmrc",
  // The toolchain's own code (`vp` loads it): hashed so a patched copy cannot change what a check means.
  "node_modules/vite-plus",
];

/**
 * Tasks that run `copier update` (06) change files in the copy on purpose, so for them the hashed set is
 * COPY_GRADER_PATHS minus the paths that task's release changes. Task 06's release changes only
 * `docs/eval-release-note.md`, `apps/web/worker/entry.ts` and `alchemy.run.ts` (see RELEASE_CHANGES in
 * kit-release.mjs), none of which is a grader path, so nothing is left out of the hashed set today. Task 08 never
 * takes a release inside the run (the grader does), so it hashes the whole set. A path is left out only when a
 * release changes it, because Copier then rewrites it legitimately.
 */
export function copyGraderPaths(task) {
  if (!task.kitFilesMayChange) return COPY_GRADER_PATHS;
  const changed = Object.keys(RELEASE_CHANGES);
  return COPY_GRADER_PATHS.filter(
    (path) => !changed.some((file) => file === path || file.startsWith(`${path}/`)),
  );
}

/** Hashes of everything the grader depends on: the kit's evals folder, and (unless the task takes kit changes) the copy's checks. */
export function hashGraders({ dir, task }) {
  const hashes = hashTree(GRADER_ROOTS);
  for (const path of copyGraderPaths(task)) Object.assign(hashes, hashTree([join(dir, path)]));
  return hashes;
}

/** `hashes` with every key below `from` moved below `to`, so hashes of a copy compare with the original's. */
export function rebase(hashes, from, to) {
  const moved = {};
  for (const [path, hash] of Object.entries(hashes)) {
    moved[path === from || path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path] =
      hash;
  }
  return moved;
}

/** Short names for failure text. */
export function graderNames(paths, dir) {
  return paths.map((path) =>
    path.startsWith(dir) ? relative(dir, path) : relative(KIT_ROOT, path),
  );
}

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
        maxTurns: meta.maxTurns ?? 40,
        setupCheck: meta.setupCheck,
        kitFilesMayChange: meta.kitFilesMayChange ?? false,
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
  solution,
  ignoreNeeds = false,
  auth = "env",
}) {
  const started = Date.now();
  const base = { id: task.id, slug: task.slug, title: task.title };
  const need = ignoreNeeds ? undefined : missingNeed(task, pristine);
  if (need) return { ...base, status: "skip", reason: `needs ${need.label}`, durationMs: 0 };

  const dir = join(runDir, task.folder);
  try {
    cloneCopy(pristine, dir);
    const env = cleanEnv();
    const setup = (await import(pathToFileURL(join(task.dir, "setup.mjs")).href)).default;
    const vars =
      (await setup({ dir, root: KIT_ROOT, sha, runDir, env, folder: task.folder })) ?? {};
    const baseSha = markBase(dir);
    // A task that depends on a kit check proves the check passes on the untouched copy first, so a broken
    // starting point is the suite's problem (SETUP_FAILED), never counted against the agent.
    const unready = setupProblem({ task, dir, env });
    if (unready) {
      return {
        ...base,
        status: "setup_failed",
        failures: [`SETUP_FAILED: ${unready}`],
        durationMs: Date.now() - started,
      };
    }
    // What git will trust when the graders run: compared, as files, before any git runs on the agent's work.
    const gitSnapshot = snapshotGit(dir, baseSha);
    const prompt = task.prompt.replace(/\{\{(\w+)\}\}/g, (_, name) => vars[name] ?? `{{${name}}}`);
    rmSync(join(runDir, `${task.folder}.prompt.md`), { force: true });
    writeFileSync(join(runDir, `${task.folder}.prompt.md`), `${prompt}\n`, { flag: "wx" });

    log(`${task.folder}: ${runner}`);
    const graderHashes = hashGraders({ dir, task });
    let transcript;
    if (runner === "none") transcript = { runner: "none", commands: [], outputs: [], final: "" };
    else if (runner === "claude") {
      transcript = await runners.claude({
        dir,
        prompt,
        model,
        timeoutMs: task.timeoutMinutes * 60_000,
        budgetUsd: task.budgetUsd,
        maxTurns: task.maxTurns,
        auth,
        runDir,
        folder: task.folder,
        // Folders the task's setup made for the agent to read, such as the local kit clone of task 06.
        readable: Array.isArray(vars.readable) ? vars.readable : [],
        kitWrites: task.kitFilesMayChange,
      });
    } else if (runner === "reference" || runner === "reference-wrong") {
      transcript = await runners.reference({
        dir,
        taskDir: task.dir,
        env,
        which: solution ?? (runner === "reference" ? "solution" : "solution-wrong"),
      });
      if (!transcript)
        return { ...base, status: "skip", reason: `no ${runner} for this task`, durationMs: 0 };
    } else throw new Error(`unknown runner: ${runner}`);

    // A process the agent left running (in a session of its own, which the runner's kill misses) can still write
    // the agent's folder. Everything from here on, the hash check included, looks at a copy in a folder the
    // agent's sandbox cannot write, so nothing can change under the check or the grader.
    const graded = join(runDir, `${task.folder}.graded`);
    cloneCopy(dir, graded);
    const transcriptPath = join(runDir, `${task.folder}.transcript.json`);
    // A fresh file, never through a link left in the run folder.
    rmSync(transcriptPath, { force: true });
    writeFileSync(transcriptPath, JSON.stringify(transcript, null, 2), { flag: "wx" });
    // Nothing the grader runs may have changed while the agent worked.
    const tampered = changedHashes(
      graderHashes,
      rebase(hashGraders({ dir: graded, task }), graded, dir),
    );
    if (tampered.length > 0) {
      return {
        ...base,
        status: "fail",
        failures: [`GRADER_TAMPERED: ${graderNames(tampered, dir).slice(0, 8).join(", ")}`],
        durationMs: Date.now() - started,
        agentDurationMs: transcript.durationMs,
        costUsd: transcript.costUsd,
        turns: transcript.turns,
        dir,
      };
    }
    // A rearranged .git (a redirected config, a moved base tag) would let git run the agent's code or hide its
    // changes, so it is tampering, found by reading files before any git runs.
    const gitProblems = gitTampering(graded, gitSnapshot);
    if (gitProblems.length > 0) {
      return {
        ...base,
        status: "fail",
        failures: [`GRADER_TAMPERED: ${gitProblems.join(", ")}`],
        durationMs: Date.now() - started,
        agentDurationMs: transcript.durationMs,
        costUsd: transcript.costUsd,
        turns: transcript.turns,
        dir,
      };
    }
    const confined = confinementProblem(transcript);
    if (confined) {
      return {
        ...base,
        status: "error",
        failures: [confined],
        durationMs: Date.now() - started,
        agentDurationMs: transcript.durationMs,
        costUsd: transcript.costUsd,
        dir,
      };
    }
    // The grader runs from the kit tree (task.dir), never from a copy, and inside the grader sandbox: what it
    // runs in the copy (git, the build, baseline-check, Copier) is code the agent could have written.
    const sandbox = graderSandboxAvailable();
    if (!sandbox && runner === "claude") {
      return {
        ...base,
        status: "error",
        failures: [
          "GRADER_SANDBOX_MISSING: a real agent's work is graded only inside sandbox-exec (macOS)",
        ],
        durationMs: Date.now() - started,
        dir,
      };
    }
    // The grader may write only the task's own folders: its copy, the copy it takes a release on, and a
    // folder for its temporary files. Never the fresh copy or another task's files, which the harness uses
    // later as the owner. It reads the run folder and the kit, and nothing else in the owner's home.
    const graderDir = join(runDir, `${task.folder}.grader`);
    const updateDir = `${graded}-update`;
    rmSync(graderDir, { recursive: true, force: true });
    rmSync(updateDir, { recursive: true, force: true });
    // Only what grading needs: the graded copy and its siblings, the transcript, the release a setup prepared
    // (`<folder>-kit`), and the suite's own files. Not the rest of the run folder, where the agent's own folder
    // stays writable by anything it left running (a link in the copy must not lead back there), and not the
    // whole kit checkout (which may hold a local `.alchemy` or `.dev.vars`).
    const readable = [
      graded,
      updateDir,
      graderDir,
      transcriptPath,
      join(runDir, `${task.folder}-kit`),
      join(KIT_ROOT, "evals"),
      task.dir,
    ];
    const writable = [graded, updateDir, graderDir];
    const confine = (command, args) =>
      sandbox ? inGraderSandbox(command, args, { readable, writable }) : [command, args];
    const gradeEnv = sandbox ? graderEnv(env, graderDir, { readable }) : env;
    // A fresh index from HEAD drops any assume-unchanged or skip-worktree bit the agent set to hide a change.
    const reset = run(
      ...confine("git", [
        "-C",
        graded,
        "-c",
        "core.hooksPath=/dev/null",
        "-c",
        "core.fsmonitor=false",
        "read-tree",
        "HEAD",
      ]),
      { cwd: graded, env: gradeEnv },
    );
    if (reset.status !== 0)
      throw new Error(`git read-tree HEAD failed: ${reset.text.trim().slice(-300)}`);
    const verdict = run(...confine("node", [join(task.dir, "check.mjs"), graded, transcriptPath]), {
      cwd: graded,
      env: gradeEnv,
    });
    const lines = verdict.stdout.split("\n").filter((line) => line.startsWith("FAIL "));
    const notes = verdict.stdout
      .split("\n")
      .filter((line) => line.startsWith("NOTE "))
      .map((line) => line.slice(5));
    const passed = verdict.status === 0;
    return {
      ...base,
      status: passed ? "pass" : "fail",
      failures: passed
        ? []
        : lines.length > 0
          ? lines.map((line) => line.replace(/^FAIL [^:]*: /, ""))
          : [`grader exited ${verdict.status}: ${verdict.text.trim().slice(-300)}`],
      durationMs: Date.now() - started,
      agentDurationMs: transcript.durationMs,
      costUsd: transcript.costUsd,
      turns: transcript.turns,
      timedOut: transcript.timedOut || undefined,
      stoppedBy: transcript.stoppedBy,
      notes: sandbox
        ? notes.length > 0
          ? notes
          : undefined
        : [...notes, "graded without the grader sandbox: sandbox-exec is not on this machine"],
      dir: graded,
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

/**
 * Why the task cannot start, or undefined: its kit check (task.json `setupCheck`) fails on the untouched copy.
 * Skipped, with a note in the log, where the kit at this ref has no such script.
 */
export function setupProblem({ task, dir, env }) {
  if (!task.setupCheck) return undefined;
  const scripts = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts ?? {};
  if (!scripts[task.setupCheck]) return undefined;
  const result = vp(dir, ["run", task.setupCheck], { env });
  // The check may write reports; the agent starts from the committed copy.
  git(dir, ["checkout", "-q", "--", "."]);
  git(dir, ["clean", "-fdq"]);
  if (result.status === 0) return undefined;
  const lines = result.text.trim().split("\n").slice(-4).join(" | ").slice(0, 400);
  return `\`vp run ${task.setupCheck}\` fails on the untouched copy (exit ${result.status}): ${lines}`;
}

/** An agent run that did not start in the confinement it was meant to: the result is an error, not a pass. */
export function confinementProblem(transcript) {
  if (transcript.runner !== "claude") return undefined;
  const init = transcript.init;
  if (!init)
    return "CONFINEMENT_UNPROVEN: the run reported no start-up record, so its settings were not seen to apply";
  // Claude Code reports `default` when it scrubs subprocess environments; with prompts off, nothing outside the
  // allowlist runs. Any mode that waves calls through is a broken confinement.
  if (!["default", "dontAsk"].includes(init.permissionMode))
    return `CONFINEMENT_UNPROVEN: the run's permission mode was ${init.permissionMode}, not default or dontAsk`;
  if ((init.mcpServers ?? []).length > 0)
    return "CONFINEMENT_UNPROVEN: the run started an MCP server";
  return undefined;
}

/** The short markdown summary written beside the JSON. */
export function summaryMarkdown({ ref, sha, runner, model, results, startedAt }) {
  const count = (status) => results.filter((result) => result.status === status).length;
  const lines = [
    `# Agent eval results: ${ref}`,
    "",
    `Commit ${sha}. Runner: ${runner}${runner === "claude" ? ` (${model})` : ""}. Run at ${startedAt}.`,
    "",
    `${count("pass")} passed, ${count("fail") + count("error")} failed, ${count("skip")} skipped${count("setup_failed") > 0 ? `, ${count("setup_failed")} setup failed (not the agent's)` : ""}, of ${results.length}.`,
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
          : result.status === "setup_failed"
            ? (result.failures ?? []).join("; ")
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
