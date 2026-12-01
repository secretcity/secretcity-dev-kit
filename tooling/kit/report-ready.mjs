// Runs `vp run ready` on this machine and records the result on the code host as a commit status
// named `ready`, for a repository whose code host has no CI runner (docs/baseline.md, "A code host
// with no runner"). The status is what a merge request or pull request shows in place of a CI job.
//   vp run ready:report
//
// It refuses a working tree with changes, so the status describes the commit and nothing else, and
// a commit the code host does not have yet. It posts through `gh` (forge: github) or `glab`
// (forge: gitlab), both of which take the project from the checkout's remote.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";

const root = new URL("../../", import.meta.url);

/** The status context both code hosts show. */
export const STATUS_NAME = "ready";

/** Each host's word for a run that is going, passed or failed. */
const STATES = {
  github: { running: "pending", passed: "success", failed: "failure" },
  gitlab: { running: "running", passed: "success", failed: "failed" },
};

/** What the status says, with nothing about the machine it ran on. */
export const DESCRIPTIONS = {
  running: "vp run ready is running on a maintainer's machine",
  passed: "vp run ready passed on a maintainer's machine",
  failed: "vp run ready failed on a maintainer's machine",
};

/** The code host service.yaml names, or github. */
export function readForge(source) {
  const forge = parseDocument(source, { uniqueKeys: true }).toJS()?.forge ?? "github";
  if (!Object.hasOwn(STATES, forge)) {
    throw new Error(`service.yaml forge must be github or gitlab, not ${String(forge)}.`);
  }
  return forge;
}

/** The command that sets the `ready` status of one commit: `{ program, args }`. */
export function statusCommand(forge, { sha, outcome, branch }) {
  const state = STATES[forge][outcome];
  const description = DESCRIPTIONS[outcome];
  if (forge === "gitlab") {
    // `:id` is the project of the checkout's remote; glab fills it in.
    const args = ["api", "--method", "POST", `projects/:id/statuses/${sha}`];
    args.push("-f", `state=${state}`, "-f", `name=${STATUS_NAME}`);
    args.push("-f", `description=${description}`);
    if (branch) args.push("-f", `ref=${branch}`);
    return { program: "glab", args };
  }
  return {
    program: "gh",
    args: [
      "api",
      "--method",
      "POST",
      `repos/{owner}/{repo}/statuses/${sha}`,
      "-f",
      `state=${state}`,
      "-f",
      `context=${STATUS_NAME}`,
      "-f",
      `description=${description}`,
    ],
  };
}

/**
 * Why the current checkout cannot be reported, or undefined. `changes` is `git status --porcelain`
 * and `remoteBranches` is `git branch -r --contains HEAD`.
 */
export function refusal({ sha, changes, remoteBranches }) {
  if (!sha) return "There is no commit to report: make a commit first.";
  if (changes.trim() !== "") {
    return "The working tree has changes. Commit or stash them, so the status describes the commit alone.";
  }
  if (remoteBranches.trim() === "") {
    return `The code host does not have ${sha.slice(0, 7)} yet. Push the branch first, then run this again.`;
  }
  return undefined;
}

function git(args) {
  try {
    return execFileSync("git", args, { cwd: fileURLToPath(root), encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

function post(forge, status) {
  const { program, args } = statusCommand(forge, status);
  const result = spawnSync(program, args, {
    cwd: fileURLToPath(root),
    encoding: "utf8",
    stdio: ["ignore", "ignore", "pipe"],
  });
  if (result.status !== 0) {
    const login = forge === "gitlab" ? "glab auth login" : "gh auth login";
    const reason = String(result.stderr || result.error?.message || "").trim();
    console.error(
      `Could not set the ${STATUS_NAME} status with ${program}: ${reason}\nCheck \`${login}\` and that you can push to the repository.`,
    );
    process.exit(1);
  }
}

function run() {
  const forge = readForge(readFileSync(new URL("service.yaml", root), "utf8"));
  const sha = git(["rev-parse", "HEAD"]);
  const branch = git(["branch", "--show-current"]);
  const problem = refusal({
    sha,
    changes: git(["status", "--porcelain"]),
    remoteBranches: git(["branch", "-r", "--contains", "HEAD"]),
  });
  if (problem) {
    console.error(problem);
    process.exit(1);
  }

  post(forge, { sha, branch, outcome: "running" });
  const ready = spawnSync("vp", ["run", "--no-cache", "ready"], {
    cwd: fileURLToPath(root),
    stdio: "inherit",
  });
  const outcome = ready.status === 0 ? "passed" : "failed";
  post(forge, { sha, branch, outcome });
  console.log(
    `Recorded ${STATUS_NAME}: ${outcome} for ${sha.slice(0, 7)}${branch ? ` on ${branch}` : ""}.`,
  );
  process.exit(ready.status === 0 ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
