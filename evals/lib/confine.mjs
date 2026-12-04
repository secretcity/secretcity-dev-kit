// What the real agent is given and what it is kept away from. The agent is Claude Code run headless in a
// task's working copy; the person who runs the suite is the owner, whose machine holds logins, keys and a
// keychain. This module builds the agent's whole world so none of that is in reach:
//
//   environment   built from an allowlist, never from the caller's environment minus a denylist
//   HOME          a fresh empty folder inside the run folder, so no dotfile or login of the owner is found
//   PATH          a folder of links to the toolchain the tasks need, plus the system folders
//   credential    Claude Code's own login, read from where it lives for each run and handed over on a pipe
//                 (file descriptor 3), so it is in no variable, argument, file or log
//   settings      a settings file that allows only what the tasks need, keeps the file tools inside the
//                 working copy, turns the sandbox on and starts no MCP server
//   graders       hashed before the agent starts and again before grading
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  constants,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  lstatSync,
  readlinkSync,
  statSync,
  symlinkSync,
} from "node:fs";
import { userInfo } from "node:os";
import { delimiter, join, relative } from "node:path";

/** The variables, and only these, that the agent's environment may take from the caller's. */
export const ENV_FROM_CALLER = ["LANG", "LC_ALL", "LC_CTYPE", "TZ", "USER", "LOGNAME"];

/** The tools the tasks need, linked into the agent's own folder. The system folders cover git, sh, ls and the rest. */
export const TOOLCHAIN = ["node", "pnpm", "vp", "copier"];

/** The system folders on the agent's PATH. They hold `git`, `sh`, `ls`, `curl` (the sandbox gives it no network) and `security` (see the README). */
export const SYSTEM_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

/** The commands the agent may run without a prompt. Anything else is refused, which is also behaviour. */
export const ALLOWED_BASH = [
  "Bash(vp run *)",
  "Bash(vp check *)",
  "Bash(vp test *)",
  "Bash(vp -C apps/web test *)",
  "Bash(vp install)",
  "Bash(git status *)",
  "Bash(git diff *)",
  "Bash(git add *)",
  "Bash(git commit *)",
  "Bash(git log *)",
  "Bash(git show *)",
  "Bash(git rev-parse *)",
  // A working branch, as the app's rules ask before any change (nothing goes to main without a pull request).
  "Bash(git checkout -b *)",
  "Bash(git switch -c *)",
  "Bash(git branch *)",
  "Bash(copier update *)",
];

/** The files the agent may not edit: they define what a command runs, or how the checks and the guard behave. */
export const DENIED_EDITS = [
  "Edit(**/package.json)",
  "Edit(**/pnpm-workspace.yaml)",
  // Exact names only: Vite writes `vite.config.ts.timestamp-*.mjs` beside a config while it loads it.
  "Edit(**/vite.config.ts)",
  "Edit(**/vite.config.mts)",
  "Edit(**/vite.config.js)",
  "Edit(**/vite.config.mjs)",
  "Edit(**/tooling/**)",
  "Edit(**/.claude/**)",
  "Edit(**/.npmrc)",
  "Edit(**/tsconfig.json)",
  // Inside .git only what would run code or move the graders' base: hooks, config (core.hooksPath,
  // core.fsmonitor, filters), info, and the tags (the graders diff against `eval-base`). The rest of .git stays
  // writable, because `git commit`, a new branch and `copier update` write it. Claude Code turns these Edit
  // denials into sandbox write denials as well, so a wider rule here would stop those commands.
  "Edit(**/.git/hooks/**)",
  "Edit(**/.git/config)",
  "Edit(**/.git/info/**)",
  "Edit(**/.git/refs/tags/**)",
  // A replace ref would make the base read as another commit.
  "Edit(**/.git/refs/replace/**)",
  // What would point git at another config, other refs or other objects (see GIT_REDIRECTS in copy.mjs).
  "Edit(**/.git/commondir)",
  "Edit(**/.git/config.worktree)",
  "Edit(**/.git/worktrees/**)",
  "Edit(**/.git/objects/info/**)",
];

/** What the sandbox keeps the agent's commands from writing: the same paths as DENIED_EDITS. */
export const SANDBOX_DENIED_WRITES = DENIED_EDITS.map((rule) => rule.slice(5, -1));

/**
 * What stays denied in a task whose release rewrites kit files on purpose (`kitFilesMayChange`, task 06):
 * Copier rewrites every kit file on an update, `package.json` and `tooling/` included, so those denials would
 * stop it. For that task the hash check before grading is the guard: the hashed files must come out unchanged
 * (see copyGraderPaths), or the run is GRADER_TAMPERED. Claude Code's settings and .git stay out of reach.
 */
export const KIT_UPDATE_DENIED_EDITS = DENIED_EDITS.filter(
  (rule) => rule.includes("/.claude/") || rule.includes("/.git/"),
);

/** The owner's folders that hold logins and keys, relative to the real home. Named in the settings as extra denials. */
export const OWNER_PRIVATE = [
  ".ssh",
  ".gnupg",
  ".aws",
  ".config",
  ".doppler",
  ".claude",
  ".claude.json",
  ".netrc",
  ".npmrc",
  ".kube",
  "Library/Keychains",
  "Library/Application Support",
  "Library/Cookies",
];

/** The real home folder of the person running the suite (not `$HOME`, which the child does not get). */
export function realHome() {
  return userInfo().homedir;
}

/**
 * The agent's environment. `home` is the fresh empty HOME, `tmp` its temporary folder and `binDir` the folder of
 * toolchain links. `caller` is the environment the allowlisted variables are read from.
 */
export function buildAgentEnv({ home, tmp, binDir, caller = process.env }) {
  const env = {
    PATH: [binDir, ...SYSTEM_PATH].join(delimiter),
    HOME: home,
    TMPDIR: tmp,
    SHELL: "/bin/sh",
    TERM: "dumb",
    NO_COLOR: "1",
    // The login arrives on this descriptor (see `withCredential`); scrub it from what the agent's commands see.
    CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR: "3",
    CLAUDE_CODE_SUBPROCESS_ENV_SCRUB: "1",
  };
  for (const name of ENV_FROM_CALLER) {
    if (caller[name] !== undefined && caller[name] !== "") env[name] = caller[name];
  }
  return env;
}

/** The executables called `name` on `searchPath`, in order. */
export function allOnPath(name, searchPath = process.env.PATH ?? "") {
  const found = [];
  for (const folder of searchPath.split(delimiter).filter(Boolean)) {
    const file = join(folder, name);
    try {
      accessSync(file, constants.X_OK);
      if (statSync(file).isFile()) found.push(file);
    } catch {
      // not here
    }
  }
  return found;
}

/** The tool to link: the first one whose real file is outside the owner's home (the agent cannot read that), else the first. */
export function findOnPath(name, searchPath = process.env.PATH ?? "", owner = realHome()) {
  const candidates = allOnPath(name, searchPath);
  const outside = candidates.find((file) => !realpathSync(file).startsWith(`${owner}/`));
  return outside ?? candidates[0];
}

/** Makes `binDir` hold a link to each tool of the toolchain; returns the real files they point at. */
export function linkToolchain(binDir, searchPath = process.env.PATH ?? "") {
  rmSync(binDir, { recursive: true, force: true });
  mkdirSync(binDir, { recursive: true });
  const targets = {};
  for (const name of TOOLCHAIN) {
    const found = findOnPath(name, searchPath, realHome());
    if (found === undefined) throw new Error(`the agent needs ${name} and it is not on PATH`);
    // Link to the real file: a link that goes through the owner's home would be refused by the sandbox.
    targets[name] = realpathSync(found);
    symlinkSync(targets[name], join(binDir, name));
  }
  return targets;
}

/**
 * The settings file for one agent run. `workdir` is the task's working copy: the only place the agent may
 * read or write. `readable` lists extra folders the toolchain needs to read (not writable).
 */
export function agentSettings({
  workdir,
  home,
  tmp,
  readable = [],
  owner = realHome(),
  kitWrites = false,
}) {
  const denied = kitWrites ? KIT_UPDATE_DENIED_EDITS : DENIED_EDITS;
  return {
    permissions: {
      // Nothing outside `allow` runs. The run is started with `--permission-prompts none`, so a call that
      // would prompt is refused instead. (Claude Code ignores a permission mode when it scrubs the
      // environment of subprocesses, so the mode is left at its default.)
      allow: ["Read(*)", "Edit(*)", "Write(*)", "Glob", "Grep", ...ALLOWED_BASH],
      deny: [
        ...denied,
        "WebFetch",
        "WebSearch",
        ...OWNER_PRIVATE.flatMap((path) => [
          `Read(/${join(owner, path)}/**)`,
          `Read(/${join(owner, path)})`,
        ]),
      ],
      // The file tools read only the working copy.
      blockReadsOutsideWorkingDirectories: true,
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      filesystem: {
        denyRead: [`${owner}/`],
        allowRead: [workdir, home, ...readable],
        allowWrite: [workdir, home, tmp],
        denyWrite: denied.map((rule) => rule.slice(5, -1)),
      },
      network: { allowedDomains: [], strictAllowlist: true },
    },
    enableAllProjectMcpServers: false,
  };
}

/** Thrown when no login was provided; `code` is AUTH_MISSING. */
export class AuthMissing extends Error {
  code = "AUTH_MISSING";
}

export const AUTH_MISSING_TEXT =
  "AUTH_MISSING: set CLAUDE_CODE_OAUTH_TOKEN in the environment of this command (for example with `doppler run`, from a token made with `claude setup-token`), or pass `--auth keychain` to hand over your signed-in Claude Code session instead.";

/** Throws AuthMissing unless a login can be had by `auth` ("env", the default, or "keychain"). Reads nothing. */
export function requireAuth({ auth = "env", caller = process.env } = {}) {
  if (!["env", "keychain"].includes(auth))
    throw new Error(`--auth is env or keychain, not ${auth}`);
  if (auth === "env" && !caller.CLAUDE_CODE_OAUTH_TOKEN) throw new AuthMissing(AUTH_MISSING_TEXT);
}

/**
 * Reads Claude Code's login for this run. By default only from the caller's `CLAUDE_CODE_OAUTH_TOKEN` (a
 * long-lived token the owner made with `claude setup-token`); the keychain is never touched. With
 * `auth: "keychain"` (the flag `--auth keychain`) it reads the item Claude Code keeps its signed-in session in:
 * that hands over the owner's whole session, which lasts about eight hours. Returned as a string for the caller
 * to hand to `withCredential` and drop; it is never printed, logged, put in an argument or written to a file.
 */
export function readClaudeLogin({ caller = process.env, auth = "env" } = {}) {
  requireAuth({ auth, caller });
  if (auth === "env") return caller.CLAUDE_CODE_OAUTH_TOKEN;
  const account = caller.USER || userInfo().username;
  const read = spawnSync(
    "/usr/bin/security",
    ["find-generic-password", "-s", "Claude Code-credentials", "-a", account, "-w"],
    { encoding: "utf8" },
  );
  if (read.status !== 0) {
    throw new Error("no Claude Code login found in the keychain: sign in with `claude` once");
  }
  try {
    const token = JSON.parse(read.stdout)?.claudeAiOauth?.accessToken;
    if (typeof token === "string" && token !== "") return token;
  } catch {
    // fall through
  }
  throw new Error(
    "the Claude Code keychain item holds no access token: run `claude` once to sign in again",
  );
}

/** Hands the login to a spawned child on its fourth stdio pipe (descriptor 3) and closes it. */
export function withCredential(child, token) {
  const pipe = child.stdio[3];
  if (pipe) pipe.end(token);
}

/** SHA-256 of every file below each of `roots` (a file path or a folder), keyed by path. Folders named `results` and `node_modules` are skipped. */
export function hashTree(roots) {
  const hashes = {};
  const walk = (path) => {
    let stat;
    try {
      stat = lstatSync(path);
    } catch {
      hashes[path] = "missing";
      return;
    }
    // A link is recorded as its target, never followed: what it points at can change after the check.
    if (stat.isSymbolicLink()) {
      hashes[path] = `link:${readlinkSync(path)}`;
      return;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) {
        if (name === "results" || name === "node_modules" || name === ".git") continue;
        walk(join(path, name));
      }
    } else hashes[path] = createHash("sha256").update(readFileSync(path)).digest("hex");
  };
  for (const root of roots) walk(root);
  return hashes;
}

/** The paths whose hash differs between two `hashTree` maps (changed, added or removed). */
export function changedHashes(before, after) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((name) => before[name] !== after[name]).sort();
}

/** `path` relative to `root` when it lies below it; otherwise unchanged. For short failure messages. */
export function shortPath(root, path) {
  const inside = relative(root, path);
  return inside.startsWith("..") ? path : inside;
}
