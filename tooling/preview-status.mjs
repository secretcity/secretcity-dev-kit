// Reads the Workers Builds status of the current commit from the code host named by service.yaml
// `forge`: GitHub check runs through `gh`, or GitLab commit statuses through `glab`. Read-only.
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

/** The latest Workers Builds result for the commit, in one shape for both hosts. */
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
      `No GitHub repository context is available for branch ${branch}. Connect a GitHub remote and authenticate gh to read Workers Builds status. No deployment was attempted.`,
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
    .filter((check) => check.name.startsWith("Workers Builds"))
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
      `Could not read GitLab commit statuses for ${branch}. Connect a GitLab remote and authenticate glab to read Workers Builds status. No deployment was attempted.`,
    );
    process.exit(0);
  }
  const finished = new Set(["success", "failed", "canceled", "skipped"]);
  return statuses
    .filter((status) => (status.name ?? "").startsWith("Workers Builds"))
    .map((status) => ({
      started: status.started_at ?? status.created_at ?? "",
      done: finished.has(status.status),
      state: status.status,
      summary: `${status.description ?? ""} ${status.target_url ?? ""}`,
      url: status.target_url,
    }));
}

const workerBuilds = forge === "gitlab" ? readGitLabBuild() : readGitHubBuild();
if (workerBuilds.length === 0) {
  console.log(
    `No Workers Builds check is recorded for ${branch} at ${commit.slice(0, 7)}. Connect this repository to Workers Builds and enable Preview builds. No deployment was attempted.`,
  );
  process.exit(0);
}

const latestBuild = workerBuilds.sort(
  (left, right) => Date.parse(right.started) - Date.parse(left.started),
)[0];
console.log(`Workers Builds: ${latestBuild.state} for ${branch} at ${commit.slice(0, 7)}.`);

const branchPreviewUrl = previewUrlFromSummary(latestBuild.summary, "Preview Alias URL");
const previewUrl = branchPreviewUrl ?? previewUrlFromSummary(latestBuild.summary, "Preview URL");
if (previewUrl) {
  console.log(`Preview URL: ${previewUrl}`);
} else if (!latestBuild.done) {
  console.log("The build has not published a Preview URL yet.");
} else if (latestBuild.state === "success") {
  console.log("The successful build output did not include a Preview URL.");
} else {
  console.log(`View build details: ${latestBuild.url}`);
}
