// Small process helpers shared by the runner, the setups, the solutions and the graders.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Variables an eval never passes on: credentials, and anything that points at a real account. */
const BLOCKED = [
  /^CLOUDFLARE_/,
  /^ALCHEMY_/,
  /^DOPPLER_/,
  /^GH_/,
  /^GITHUB_/,
  /^SSH_/,
  /^AWS_/,
  /^NPM_TOKEN$/,
  /^ANTHROPIC_API_KEY$/,
  /^CLAUDE_CODE_OAUTH_TOKEN$/,
  /^BASELINE_CHECK_/,
];

/**
 * The environment the harness's own processes get (the copy, the setups, the graders): the caller's, minus
 * credentials. The real agent does not use this: its environment is built from an allowlist (confine.mjs).
 */
export function cleanEnv(base = process.env, extra = {}) {
  const env = {};
  for (const [name, value] of Object.entries(base)) {
    if (value === undefined || BLOCKED.some((pattern) => pattern.test(name))) continue;
    env[name] = value;
  }
  return { ...env, ...extra };
}

/** Runs a command and returns `{ status, stdout, stderr, text }`; never throws on a non-zero exit. */
export function run(command, args, { cwd, env = cleanEnv(), input, timeoutMs = 600_000 } = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env,
    input,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  });
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  return {
    status: result.status ?? (result.error ? 127 : 1),
    stdout,
    stderr,
    text: `${stdout}${stderr}`,
    error: result.error,
  };
}

/**
 * Files in `.git` that point git at another config, other refs or other objects. A repository that has one
 * could make git run code from a config the agent wrote (a filter), so the harness's git refuses it.
 */
export const GIT_REDIRECTS = [
  "commondir",
  "config.worktree",
  "worktrees",
  "objects/info/alternates",
  "objects/info/http-alternates",
];

/**
 * The redirects present in `<dir>/.git`. An empty `worktrees` folder is not one: git uses it only through the
 * entries inside it, and Claude Code's sandbox makes it empty when a deny rule names a path inside it.
 */
export function gitRedirects(dir) {
  return GIT_REDIRECTS.filter((path) => {
    const full = join(dir, ".git", path);
    if (!existsSync(full)) return false;
    if (path === "worktrees") {
      try {
        return readdirSync(full).length > 0;
      } catch {
        return true;
      }
    }
    return true;
  });
}

/**
 * `git -C <dir> ...args`, returning the trimmed standard output; throws when git fails. Refuses a repository
 * whose `.git` is redirected (GIT_REDIRECTS). `add` starts from a fresh index built from HEAD, so an
 * assume-unchanged or skip-worktree bit left in the copy cannot hide a change.
 */
export function git(dir, args, options = {}) {
  const redirected = gitRedirects(dir);
  if (redirected.length > 0) {
    throw new Error(
      `refusing to run git in ${dir}: .git/${redirected.join(", .git/")} redirects it`,
    );
  }
  if (args[0] === "add") {
    // A repository with no commit yet has no HEAD: its fresh index is the empty one.
    const hasHead =
      run("git", ["-C", dir, "rev-parse", "--verify", "-q", "HEAD^{commit}"], options).status === 0;
    gitRaw(dir, hasHead ? ["read-tree", "HEAD"] : ["read-tree", "--empty"], options);
  }
  return gitRaw(dir, args, options);
}

function gitRaw(dir, args, options) {
  const result = run(
    "git",
    [
      "-C",
      dir,
      // A replace ref the agent wrote must not make one commit read as another.
      "--no-replace-objects",
      "-c",
      "user.name=eval",
      "-c",
      "user.email=eval@example.test",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      // The copy's own config points hooks at `.vite-hooks/_` in the working tree, which the agent can write.
      // A grader's commit runs no hook and no file monitor the agent could have planted.
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      ...args,
    ],
    options,
  );
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed in ${dir}: ${result.text.trim()}`);
  }
  return result.stdout.trim();
}

/** `vp <args>` in a copy. */
export function vp(dir, args, options = {}) {
  return run("vp", args, { cwd: dir, ...options });
}
