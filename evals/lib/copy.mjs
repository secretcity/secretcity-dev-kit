// Makes the fresh copy every task starts from: `copier copy` of the kit at a ref, `git init`, `vp install`,
// `kit:init`, one commit. The copy is made once per run; each task gets its own clone of it, so a task
// cannot see another's work, and the copy is made from a committed ref, never from a dirty working tree.
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanEnv, git, run, vp } from "./sh.mjs";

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

/** Puts the task's starting point in place: one commit, tagged, so graders can diff against it. */
export function markBase(dir) {
  commitAll(dir, "eval setup");
  git(dir, ["tag", "-f", BASE_TAG]);
}

/** True when every path exists under `dir`. */
export function hasAll(dir, paths) {
  return paths.every((path) => existsSync(join(dir, path)));
}
