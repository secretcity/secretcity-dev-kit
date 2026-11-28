import { execFileSync } from "node:child_process";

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
  const response = execFileSync("gh", ["api", `repos/${repository}/commits/${commit}/check-runs`], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  checks = JSON.parse(response).check_runs;
} catch {
  console.error(
    "Could not read GitHub check runs for the current commit. Verify gh authentication and repository access.",
  );
  process.exit(1);
}

const workerBuilds = checks.filter((check) => check.name.startsWith("Workers Builds"));
if (workerBuilds.length === 0) {
  console.log(
    `No Workers Builds check is recorded for ${branch} at ${commit.slice(0, 7)}. Connect this repository to Workers Builds and enable Preview builds. No deployment was attempted.`,
  );
  process.exit(0);
}

const latestBuild = workerBuilds.sort((left, right) => {
  return (
    Date.parse(right.started_at ?? right.completed_at ?? "") -
    Date.parse(left.started_at ?? left.completed_at ?? "")
  );
})[0];
const state = latestBuild.status === "completed" ? latestBuild.conclusion : latestBuild.status;
console.log(`Workers Builds: ${state} for ${branch} at ${commit.slice(0, 7)}.`);

const summary = latestBuild.output?.summary ?? "";
const branchPreviewUrl = previewUrlFromSummary(summary, "Preview Alias URL");
const previewUrl = branchPreviewUrl ?? previewUrlFromSummary(summary, "Preview URL");
if (previewUrl) {
  console.log(`Preview URL: ${previewUrl}`);
} else if (latestBuild.status !== "completed") {
  console.log("The build has not published a Preview URL yet.");
} else if (latestBuild.conclusion === "success") {
  console.log("The successful build output did not include a Preview URL.");
} else {
  console.log(`View build details: ${latestBuild.html_url}`);
}
