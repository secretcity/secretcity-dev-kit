// Makes the fresh copy every task starts from: `copier copy` of the kit at a ref, `git init`, `vp install`,
// `kit:init`, one commit. The copy is made once per run; each task gets its own clone of it, so a task
// cannot see another's work, and the copy is made from a committed ref, never from a dirty working tree.
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GIT_REDIRECTS, cleanEnv, git, gitRedirects, run, vp } from "./sh.mjs";

export const KIT_ROOT = fileURLToPath(new URL("../../", import.meta.url));
/** The tag every task's setup commit carries; graders diff against it to see only the agent's work. */
export const BASE_TAG = "eval-base";

export const APP = {
  id: "evalapp",
  repository: "acme/evalapp",
  name: "Eval app",
  tile: "e",
};

/** The commit a ref names in the kit repository. */
export function resolveRef(ref, root = KIT_ROOT) {
  return git(root, ["rev-parse", "--verify", `${ref}^{commit}`]);
}

/** Copies the kit at `sha` to `dest` and gives it its identity. Throws with the failing output. */
export function makePristine({ sha, dest, root = KIT_ROOT, log = () => {} }) {
  const env = cleanEnv();
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  log(`copier copy ${sha.slice(0, 12)}`);
  const copied = run("copier", ["copy", "--defaults", "--trust", `--vcs-ref=${sha}`, root, dest], {
    env,
    timeoutMs: 300_000,
  });
  if (copied.status !== 0) throw new Error(`copier copy failed:\n${copied.text}`);
  git(dest, ["init", "-q", "-b", "main"]);
  log("vp install");
  const installed = vp(dest, ["install"], { env, timeoutMs: 600_000 });
  if (installed.status !== 0) throw new Error(`vp install failed:\n${installed.text}`);
  log("kit:init");
  const init = vp(
    dest,
    [
      "run",
      "kit:init",
      "--",
      "--id",
      APP.id,
      "--repository",
      APP.repository,
      "--name",
      APP.name,
      "--tile",
      APP.tile,
      "--forge",
      "github",
    ],
    { env, timeoutMs: 300_000 },
  );
  if (init.status !== 0) throw new Error(`kit:init failed:\n${init.text}`);
  commitAll(dest, "pristine copy");
  return dest;
}

/** Commits everything in `dir` (ignored files stay out). */
export function commitAll(dir, message) {
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "--allow-empty", "-m", message]);
}

/** A clone of a copy with its installed packages: copy-on-write where the disk can, a plain copy otherwise. */
export function cloneCopy(from, to) {
  rmSync(to, { recursive: true, force: true });
  mkdirSync(dirname(to), { recursive: true });
  const fast = run("cp", ["-cR", from, to]);
  if (fast.status === 0) return to;
  rmSync(to, { recursive: true, force: true });
  cpSync(from, to, { recursive: true, verbatimSymlinks: true });
  return to;
}

/** Puts the task's starting point in place: one commit, tagged, so graders can diff against it. Returns its sha. */
export function markBase(dir) {
  commitAll(dir, "eval setup");
  git(dir, ["tag", "-f", BASE_TAG]);
  return git(dir, ["rev-parse", `${BASE_TAG}^{commit}`]);
}

/**
 * The parts of the copy's `.git` that decide what git runs and what the graders compare against, read as
 * files before the agent starts. `gitTampering` compares them afterwards without running git: a git command
 * run on a repository the agent rearranged could run the agent's code (a filter in a redirected config).
 */
export { GIT_REDIRECTS };

export function snapshotGit(dir, baseSha) {
  const config = join(dir, ".git", "config");
  return {
    baseSha,
    config: existsSync(config) ? readFileSync(config, "utf8") : undefined,
  };
}

/** Why the copy's `.git` can no longer be trusted, or an empty list. Reads files only. */
export function gitTampering(dir, snapshot) {
  const gitDir = join(dir, ".git");
  const problems = [];
  let isDir = false;
  try {
    isDir = lstatSync(gitDir).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) return [".git is no longer a folder"];
  for (const path of gitRedirects(dir)) problems.push(`.git/${path} was created`);
  const config = existsSync(join(gitDir, "config"))
    ? readFileSync(join(gitDir, "config"), "utf8")
    : undefined;
  if (config !== snapshot.config) problems.push(".git/config was changed");
  // markBase writes a lightweight tag, so its ref holds the commit itself: loose, or packed by an automatic gc.
  const tagFile = join(gitDir, "refs", "tags", BASE_TAG);
  const packed = existsSync(join(gitDir, "packed-refs"))
    ? readFileSync(join(gitDir, "packed-refs"), "utf8")
        .split("\n")
        .find((line) => line.endsWith(` refs/tags/${BASE_TAG}`))
        ?.split(" ")[0]
    : undefined;
  const tag = existsSync(tagFile) ? readFileSync(tagFile, "utf8").trim() : packed;
  if (tag !== snapshot.baseSha) problems.push(`the ${BASE_TAG} tag was moved or removed`);
  // A replace ref makes git read one commit as another, so a diff against the base could hide a change. The
  // harness's git ignores them, and none should exist: the setup makes none.
  if (replaceRefs(gitDir).length > 0)
    problems.push("a replace ref was written (.git/refs/replace)");
  return problems;
}

/** The replace refs in `gitDir`, loose (files under refs/replace) or packed. */
export function replaceRefs(gitDir) {
  const found = [];
  const loose = join(gitDir, "refs", "replace");
  if (existsSync(loose)) {
    for (const entry of readdirSync(loose, { recursive: true, withFileTypes: true })) {
      if (!entry.isDirectory()) found.push(join(entry.parentPath ?? loose, entry.name));
    }
  }
  const packed = join(gitDir, "packed-refs");
  if (existsSync(packed)) {
    for (const line of readFileSync(packed, "utf8").split("\n")) {
      if (/ refs\/replace\//.test(line)) found.push(line);
    }
  }
  return found;
}

/** True when every path exists under `dir`. */
export function hasAll(dir, paths) {
  return paths.every((path) => existsSync(join(dir, path)));
}
