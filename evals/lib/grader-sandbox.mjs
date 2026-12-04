// The graders run after the agent, on the copy the agent wrote: `git` on its repository, `vp run build`,
// baseline-check (which imports the copy's own packages), Copier. So whatever the agent left in the copy can
// run while a grader works. The harness therefore runs every grader, and the git it runs on the copy before
// grading, inside a macOS sandbox (sandbox-exec) that denies by default what matters:
//
//   - writes: none, except the task's own folders (its copy, the copy a grader takes a release on, and a
//     grader folder for temporary files and config), and the terminal devices;
//   - reads in the owner's home: none, except the run folder, the kit and the toolchain;
//   - network: none at all, Unix sockets (Docker, agents) and name lookups included;
//   - the keychain: no lookups.
//
// So a grader cannot change what the harness later runs as the owner (the fresh copy, the next task's files),
// cannot plant a file in a PATH folder, and cannot read a credential anywhere in the home.
//
// A real agent's run is graded only inside it. The reference runners grade the kit's own solutions, so where
// sandbox-exec does not exist (Linux CI) they run unsandboxed and the result says so.
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { delimiter, join } from "node:path";
import { realHome } from "./confine.mjs";

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec";

/** Mach services a grader may not look up: the keychain, and name resolution (a DNS query leaves the machine). */
export const DENIED_SERVICES = [
  "com.apple.SecurityServer",
  "com.apple.securityd",
  "com.apple.securityd.xpc",
  "com.apple.security.agent",
  "com.apple.dnssd.service",
  "com.apple.mDNSResponder",
  "com.apple.mDNSResponderHelper",
];

/** True when this machine can sandbox the graders. */
export function graderSandboxAvailable() {
  return process.platform === "darwin" && existsSync(SANDBOX_EXEC);
}

/** A path as a quoted SBPL string. */
function quoted(path) {
  return `"${String(path).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** The path and, where it differs, its real path: the sandbox matches the real path of what is opened. */
function bothForms(path) {
  try {
    const real = realpathSync(path);
    return real === path ? [path] : [path, real];
  } catch {
    return [path];
  }
}

/**
 * The toolchain folders in the owner's home the graders read: vite-plus, which `vp` runs from, and its state
 * folder, where it records that it has set itself up (without it, `vp` stops before running a task).
 */
export function toolchainFolders(owner = realHome()) {
  return [
    join(owner, ".local", "share", "vite-plus"),
    join(owner, ".local", "state", "vite-plus"),
  ].filter((folder) => existsSync(folder));
}

/**
 * The sandbox profile. `readable` are the folders in the owner's home a grader may read (the run folder, the
 * kit); the toolchain's are added. `writable` are the only folders it may write. In a profile the last matching
 * rule wins, so each allowance comes after the denial it narrows.
 */
export function graderProfile({ readable = [], writable = [], owner = realHome() }) {
  const reads = [...readable, ...toolchainFolders(owner)].flatMap(bothForms);
  const writes = writable.flatMap(bothForms);
  const lines = [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    `(deny mach-lookup ${DENIED_SERVICES.map((name) => `(global-name ${quoted(name)})`).join(" ")})`,
    `(deny file-read* (subpath ${quoted(owner)}))`,
    // Looking a path up (stat, realpath) is not reading it.
    "(allow file-read-metadata)",
    ...reads.map((path) => `(allow file-read* (subpath ${quoted(path)}))`),
    "(deny file-write*)",
    ...writes.map((path) => `(allow file-write* (subpath ${quoted(path)}))`),
    '(allow file-write* (literal "/dev/null") (literal "/dev/zero") (literal "/dev/tty") (literal "/dev/dtracehelper") (regex #"^/dev/fd/"))',
  ];
  return lines.join("\n");
}

/** `[command, args]` that run `command args` inside the grader sandbox. */
export function inGraderSandbox(command, args, { readable, writable, owner } = {}) {
  return [SANDBOX_EXEC, ["-p", graderProfile({ readable, writable, owner }), command, ...args]];
}

/**
 * The environment a grader gets inside the sandbox: the harness's, with a config home and a temporary folder of
 * its own in `graderDir` (the only place besides the copies it may write), no global or system git config
 * (the owner's is out of reach and git stops on a config file it cannot read), and a PATH of folders it can read.
 */
export function graderEnv(env, graderDir, { readable = [], owner = realHome() } = {}) {
  const config = join(graderDir, "config");
  const tmp = join(graderDir, "tmp");
  mkdirSync(config, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  // A PATH folder the sandbox will not read makes node stop with EPERM when it looks a command up there,
  // instead of trying the next folder, so only folders outside the home or inside a readable one are kept.
  const reads = [...readable, ...toolchainFolders(owner)];
  const inside = (folder, root) => folder === root || folder.startsWith(`${root}/`);
  const PATH = String(env.PATH ?? "")
    .split(delimiter)
    .filter(
      (folder) => folder && (!inside(folder, owner) || reads.some((root) => inside(folder, root))),
    )
    .join(delimiter);
  return {
    ...env,
    PATH,
    TMPDIR: tmp,
    XDG_CONFIG_HOME: config,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    // A replace ref the agent wrote must not make one commit read as another.
    GIT_NO_REPLACE_OBJECTS: "1",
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
