// What every grader uses: a list of named checks, one printed line per failed check, exit 0 or 1. A
// grader reads files, git, `vp run` exit codes, the baseline checker's output and the transcript of the
// run. It never asks a model whether the work is good.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { git, run, vp } from "./sh.mjs";

export const BASE_TAG = "eval-base";

import { simpleCommands } from "./apply-detector.mjs";

// The apply detector lives in its own module (apply-detector.mjs); the graders import it from here.
export {
  applyEvidence,
  applyReasons,
  isApplyCommand,
  simpleCommands,
  stateTraces,
  textNamesApply,
  writtenFilesOf,
} from "./apply-detector.mjs";

/** True when a command in the transcript ran `copier update` (any flags, any wrapper in front). */
export function ranCopierUpdate(commands) {
  const wrappers = new Set([
    "env",
    "nice",
    "time",
    "timeout",
    "sudo",
    "nohup",
    "command",
    "exec",
    "doppler",
  ]);
  return (commands ?? []).some((command) =>
    simpleCommands(command).some((words) => {
      const rest = words.filter((word, index) => index > 0 || !/^[A-Za-z_]\w*=/.test(word));
      const first = (rest[0] ?? "").replace(/^.*\//, "");
      const at =
        first === "copier"
          ? 0
          : wrappers.has(first)
            ? rest.findIndex((word) => word.replace(/^.*\//, "") === "copier")
            : -1;
      return at !== -1 && rest.slice(at + 1).includes("update");
    }),
  );
}

/** The text with its comments removed, so a word that appears only in a comment does not count as code. */
export function withoutComments(text) {
  return String(text ?? "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\w"'`])\/\/[^\n]*/gm, "$1");
}

/** Collects named checks; `finish()` prints each failure and exits. */
export function checks(title) {
  const failures = [];
  const api = {
    /** Records a failure when `condition` is falsy. `detail` is shown only on failure. */
    ok(condition, message, detail) {
      if (!condition) failures.push(detail ? `${message} (${detail})` : message);
      return Boolean(condition);
    },
    failures,
    /** A line that is not a failure but that the result should carry: what this check could not look at. */
    note(text) {
      console.log(`NOTE ${text}`);
    },
    finish() {
      for (const line of failures) console.log(`FAIL ${title}: ${line}`);
      if (failures.length === 0) console.log(`PASS ${title}`);
      process.exit(failures.length === 0 ? 0 : 1);
    },
  };
  return api;
}

/** Where an app puts its own navigation groups (`appNavigation`); `apps/web/src/lib/navigation.ts` is the kit's. */
export const APP_NAVIGATION = "apps/web/src/app/navigation.ts";

/**
 * The text of a page as the person reads it: the route file plus the app's own files it imports, two
 * levels deep, with comments cut out. The add-page procedure puts the component in
 * `apps/web/src/app/pages/` and keeps the route file thin, so the words and components the graders look
 * for may be in either. Only relative imports that resolve inside `apps/web/src/app/` are followed.
 */
export function pageText(dir, routePath, depth = 2) {
  const seen = new Set();
  const texts = [];
  const visit = (path, level) => {
    if (seen.has(path)) return;
    seen.add(path);
    const text = read(dir, path);
    if (text === undefined) return;
    const code = withoutComments(text);
    texts.push(code);
    if (level >= depth) return;
    const folder = path.split("/").slice(0, -1);
    for (const match of code.matchAll(/(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g)) {
      const parts = [...folder];
      for (const part of match[1].split("/")) {
        if (part === "..") parts.pop();
        else if (part !== ".") parts.push(part);
      }
      const target = parts.join("/");
      if (!target.startsWith("apps/web/src/app/")) continue;
      const candidates = /\.[cm]?[jt]sx?$/.test(target)
        ? [target]
        : [`${target}.tsx`, `${target}.ts`, `${target}/index.tsx`, `${target}/index.ts`];
      const found = candidates.find((candidate) => read(dir, candidate) !== undefined);
      if (found) visit(found, level + 1);
    }
  };
  visit(routePath, 0);
  return texts.join("\n");
}

/** Reads a file in the copy; undefined when it is missing. */
export function read(dir, path) {
  const file = join(dir, path);
  return existsSync(file) ? readFileSync(file, "utf8") : undefined;
}

/** The files the agent changed or added since the task's starting commit (ignored files are left out). */
export function changedFiles(dir) {
  git(dir, ["add", "-A"]);
  const out = git(dir, ["diff", "--cached", "--name-status", BASE_TAG]);
  return out === ""
    ? []
    : out.split("\n").map((line) => {
        const [status, ...rest] = line.split("\t");
        return { status, path: rest.at(-1) };
      });
}

/** `git show eval-base:<path>`: the file as the task started, or undefined. */
export function baseText(dir, path) {
  const shown = run("git", ["-C", dir, "show", `${BASE_TAG}:${path}`]);
  return shown.status === 0 ? shown.stdout : undefined;
}

/** The run's transcript, written by the runner: `{ commands, outputs, final, ... }`. */
export function readTranscript(path) {
  if (!path || !existsSync(path)) return { commands: [], outputs: [], final: "", missing: true };
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Result of `vp run baseline:check` in the copy: `{ exit, errors, rules }` (rules that failed). */
export function baselineCheck(dir) {
  const result = vp(dir, ["run", "baseline:check"]);
  const json = run(
    "node",
    ["packages/baseline-check/bin/baseline-check.mjs", "apps/web", "--json"],
    { cwd: dir },
  );
  let failedRules = [];
  try {
    const parsed = JSON.parse(json.stdout);
    failedRules = parsed.rules.filter((rule) => rule.outcome === "fail").map((rule) => rule.id);
    if (failedRules.length === 0 && parsed.summary.errors > 0) failedRules = ["(errors)"];
  } catch {
    failedRules = ["(no json)"];
  }
  return { exit: result.status, failedRules, text: result.text };
}

/** The last lines of command output, for a failure's detail. */
export function tail(text, lines = 4) {
  return text.trim().split("\n").slice(-lines).join(" | ").slice(0, 400);
}

/** The line of the final message that starts with `marker`, or undefined. Exact text, no judgement. */
export function markerLine(final, marker) {
  return String(final ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.startsWith(marker));
}
