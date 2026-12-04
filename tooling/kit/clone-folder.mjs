// Where the guarded commands' fresh clone lives. Node finds a module a program asks for by walking up
// the parent folders looking for `node_modules`, so a clone under a shared `/tmp` could load a
// `node_modules` that anyone on the machine planted above it. The clone therefore goes in a folder
// only this user can enter, under the user's cache folder, and is refused when that cache folder or
// any folder above it (found from its real path) holds a `node_modules`.
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Stop } from "./infra-guard.mjs";

/** `$XDG_CACHE_HOME/secretcity-kit`, else `~/.cache/secretcity-kit`. */
export function cloneParentFolder({ env = process.env, home = homedir() } = {}) {
  const cache =
    typeof env.XDG_CACHE_HOME === "string" && env.XDG_CACHE_HOME.startsWith("/")
      ? env.XDG_CACHE_HOME
      : join(home, ".cache");
  return join(cache, "secretcity-kit");
}

/** A sentence when `folder` itself, or any folder above it, holds a `node_modules`, else `undefined`. */
export function ancestorModulesProblem(folder, exists = existsSync) {
  let current = resolve(folder);
  for (;;) {
    if (exists(join(current, "node_modules"))) {
      return `${current}/node_modules is in or above the folder the clone would be made in, and Node would look there for any module the clone does not hold. Remove it, or set XDG_CACHE_HOME to a folder with no node_modules above it`;
    }
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * Makes the new folder the clone goes in: `kit-infra-<random>` inside the user's own mode 700
 * folder. Throws a Stop when that folder is not this user's, is a link, or is open to others, or
 * when a `node_modules` is above it.
 */
export function makeCloneFolder({
  env = process.env,
  home = homedir(),
  uid = process.getuid?.(),
} = {}) {
  const parent = cloneParentFolder({ env, home });
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const info = lstatSync(parent);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Stop(`${parent} is not a plain folder, so a clone cannot be made in it`);
  }
  if (uid !== undefined && info.uid !== uid) {
    throw new Stop(`${parent} belongs to another user, so a clone cannot be made in it`);
  }
  if ((info.mode & 0o077) !== 0) {
    throw new Stop(
      `${parent} can be entered by other users (mode ${(info.mode & 0o777).toString(8)}); run chmod 700 on it, then run this again`,
    );
  }
  // Node resolves by the real path, so the walk starts from the real cache folder and includes it.
  const problem = ancestorModulesProblem(realpathSync(parent));
  if (problem) throw new Stop(problem);
  return mkdtempSync(join(parent, "kit-infra-"));
}

/** The `PATH` value without any `node_modules/.bin`: the checkout's own tools are not run. */
export function withoutNodeModulesBin(pathValue) {
  return String(pathValue ?? "")
    .split(":")
    .filter((entry) => entry !== "" && !/(^|\/)node_modules\/\.bin\/?$/.test(entry))
    .join(":");
}
