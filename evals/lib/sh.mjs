// Small process helpers shared by the runner, the setups, the solutions and the graders.
import { spawnSync } from "node:child_process";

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

/** `git -C <dir> ...args`, returning the trimmed standard output; throws when git fails. */
export function git(dir, args, options = {}) {
  const result = run(
    "git",
    [
      "-C",
      dir,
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
