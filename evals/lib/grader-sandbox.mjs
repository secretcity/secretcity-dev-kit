// The graders run after the agent, on the copy the agent wrote: `git` on its repository, `vp run build`,
// baseline-check (which imports the copy's own packages), Copier. So whatever the agent left in the copy can
// run while a grader works. The harness therefore runs every grader, and the git it runs on the copy before
// grading, inside a macOS sandbox (sandbox-exec) that:
//
//   - has no network, except local Unix sockets;
//   - cannot read the owner's private folders (the same list the agent is kept from, OWNER_PRIVATE);
//   - cannot write anywhere in the owner's home except the run folder;
//   - cannot ask the keychain for a secret.
//
// A real agent's run is graded only inside it. The reference runners grade the kit's own solutions, so where
// sandbox-exec does not exist (Linux CI) they run unsandboxed and the result says so.
import { existsSync, mkdirSync } from "node:fs";
import { delimiter, join } from "node:path";
import { OWNER_PRIVATE, realHome } from "./confine.mjs";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/** True when this machine can sandbox the graders. */
export function graderSandboxAvailable() {
  return process.platform === "darwin" && existsSync(SANDBOX_EXEC);
}

/** A path as a quoted SBPL string. */
function quoted(path) {
  return `"${String(path).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * The sandbox profile for grading the run in `runDir`. `writable` adds folders in the owner's home that the
 * graders' tools must write (caches); each must be named exactly.
 */
export function graderProfile({ runDir, owner = realHome(), writable = [] }) {
  const lines = [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(allow network* (remote unix-socket))",
    ...OWNER_PRIVATE.map(
      (path) => `(deny file-read* file-write* (subpath ${quoted(join(owner, path))}))`,
    ),
    `(deny file-write* (subpath ${quoted(owner)}))`,
    ...[runDir, ...writable].map((path) => `(allow file-write* (subpath ${quoted(path)}))`),
    '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd"))',
  ];
  return lines.join("\n");
}

/** `[command, args]` that run `command args` inside the grader sandbox. */
export function inGraderSandbox(command, args, { runDir, owner, writable } = {}) {
  return [SANDBOX_EXEC, ["-p", graderProfile({ runDir, owner, writable }), command, ...args]];
}

/**
 * The environment a grader gets inside the sandbox: the harness's, with a config home of its own in the run
 * folder and no global or system git config, because the owner's `~/.config` is out of reach and git stops
 * on a config file it cannot read.
 */
export function graderEnv(env, runDir, owner = realHome()) {
  const config = join(runDir, ".grader-config");
  mkdirSync(config, { recursive: true });
  // A PATH folder inside a denied folder (a shell's own bin in ~/.config) makes node stop with EPERM when it
  // looks a command up there, instead of trying the next folder, so those folders are left out.
  const private_ = OWNER_PRIVATE.map((path) => join(owner, path));
  const PATH = String(env.PATH ?? "")
    .split(delimiter)
    .filter((folder) => folder && !private_.some((p) => folder === p || folder.startsWith(`${p}/`)))
    .join(delimiter);
  return {
    ...env,
    PATH,
    XDG_CONFIG_HOME: config,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    // Every git a grader starts (Copier's too): no background gc writing into a folder being removed, no
    // file monitor daemon, no hooks.
    GIT_CONFIG_COUNT: "3",
    GIT_CONFIG_KEY_0: "gc.auto",
    GIT_CONFIG_VALUE_0: "0",
    GIT_CONFIG_KEY_1: "core.fsmonitor",
    GIT_CONFIG_VALUE_1: "false",
    GIT_CONFIG_KEY_2: "core.hooksPath",
    GIT_CONFIG_VALUE_2: "/dev/null",
  };
}
