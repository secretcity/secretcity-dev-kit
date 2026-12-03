// Reads the Preview status of the current commit from the code host named by service.yaml `forge`:
// GitHub check runs through `gh`, or GitLab commit statuses through `glab`. Read-only.
//
// A Preview is the Alchemy stack's `pr-<n>` stage (docs/delivery.md). Whatever deploys it records a
// check or status whose name starts with `Preview` and whose summary holds a `Preview URL: <url>` line.
// The kit's own CI only verifies and records none, so a repository that does not deploy Previews
// sees "no Preview check" here.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseDocument } from "yaml";

function readCommand(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return undefined;
  }
}

function previewUrlFromSummary(summary, label) {
  const escapedLabel = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = summary.match(new RegExp(`${escapedLabel}:\\s*(https?:\\/\\/[^\\s<>]+)`, "i"));
  if (!match) return undefined;

  try {
    const url = new URL(match[1].replace(/[),.;]+$/, ""));
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

const branch = readCommand("git", ["branch", "--show-current"]);
const commit = readCommand("git", ["rev-parse", "HEAD"]);
if (!branch || !commit) {
  console.log(
    "Preview status unavailable: check out a named Git branch first. No deployment was attempted.",
  );
  process.exit(0);
}

const forge =
  parseDocument(readFileSync(new URL("../service.yaml", import.meta.url), "utf8")).toJS()?.forge ??
  "github";

/** The name every Preview check or status starts with. */
const PREVIEW_CHECK_PREFIX = "Preview";

/** The latest Preview result for the commit, in one shape for both hosts. */
function readGitHubBuild() {
  const repository = readCommand("gh", [
    "repo",
    "view",
    "--json",
    "nameWithOwner",
    "--jq",
    ".nameWithOwner",
  ]);
  if (!repository) {
    console.log(
      `No GitHub repository context is available for branch ${branch}. Connect a GitHub remote and authenticate gh to read the Preview status. No deployment was attempted.`,
    );
    process.exit(0);
  }
  let checks;
  try {
    const response = execFileSync(
      "gh",
      ["api", `repos/${repository}/commits/${commit}/check-runs`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    checks = JSON.parse(response).check_runs;
  } catch {
    console.error(
      "Could not read GitHub check runs for the current commit. Verify gh authentication and repository access.",
    );
    process.exit(1);
  }
  return checks
    .filter((check) => check.name.startsWith(PREVIEW_CHECK_PREFIX))
    .map((check) => ({
      started: check.started_at ?? check.completed_at ?? "",
      done: check.status === "completed",
      state: check.status === "completed" ? check.conclusion : check.status,
      summary: check.output?.summary ?? "",
      url: check.html_url,
    }));
}

function readGitLabBuild() {
  let statuses;
  try {
    // `:id` is the project of the current checkout's remote; glab fills it in.
    const response = execFileSync(
      "glab",
      ["api", `projects/:id/repository/commits/${commit}/statuses`],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    statuses = JSON.parse(response);
  } catch {
    console.log(
      `Could not read GitLab commit statuses for ${branch}. Connect a GitLab remote and authenticate glab to read the Preview status. No deployment was attempted.`,
    );
    process.exit(0);
  }
  const finished = new Set(["success", "failed", "canceled", "skipped"]);
  return statuses
    .filter((status) => (status.name ?? "").startsWith(PREVIEW_CHECK_PREFIX))
    .map((status) => ({
      started: status.started_at ?? status.created_at ?? "",
      done: finished.has(status.status),
      state: status.status,
      summary: `${status.description ?? ""} ${status.target_url ?? ""}`,
      url: status.target_url,
    }));
}

const previewChecks = forge === "gitlab" ? readGitLabBuild() : readGitHubBuild();
if (previewChecks.length === 0) {
  console.log(
    `No Preview check is recorded for ${branch} at ${commit.slice(0, 7)}. A Preview exists only where this repository deploys the pr-<n> stage and records a check named Preview. No deployment was attempted.`,
  );
  process.exit(0);
}

const latestBuild = previewChecks.sort(
  (left, right) => Date.parse(right.started) - Date.parse(left.started),
)[0];
console.log(`Preview: ${latestBuild.state} for ${branch} at ${commit.slice(0, 7)}.`);

const branchPreviewUrl = previewUrlFromSummary(latestBuild.summary, "Preview Alias URL");
const previewUrl = branchPreviewUrl ?? previewUrlFromSummary(latestBuild.summary, "Preview URL");
if (previewUrl) {
  console.log(`Preview URL: ${previewUrl}`);
} else if (!latestBuild.done) {
  console.log("The Preview has not published its URL yet.");
} else if (latestBuild.state === "success") {
  console.log("The successful Preview check did not include a Preview URL.");
} else {
  console.log(`View the Preview details: ${latestBuild.url}`);
}
