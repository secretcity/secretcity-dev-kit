// The one Preview comment on a pull request (docs/design/pr-previews.md, "What is posted"): created
// once, edited in place, found by its marker on the second line AND its author (a comment by anyone
// else that carries the marker is ignored).
//
// The body is built only from the stage, the validated Preview URL, the head commit, the step
// results, an error code and the run's address. Never the title, the branch name, the description or
// any other text from the pull request. Every value is checked against its pattern first, and an
// error code is turned into its own sentence from preview-stage.mjs, not from any output text.
//
// Run by the `comment` job of .github/workflows/pr-preview.yml with GH_TOKEN, the event payload and
// the jobs' outputs in its environment. It installs nothing.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REFUSALS, readPullRequestContext } from "./preview-stage.mjs";

/** The marker on the comment's second line. */
export const COMMENT_MARKER = "<!-- kit:pr-preview -->";
/** The only author whose comment is ever edited. */
export const COMMENT_AUTHOR = "github-actions[bot]";

const STEP_SENTENCES = Object.freeze({
  PLAN_FAILED: "The plan step failed.",
  DEPLOY_FAILED: "alchemy deploy failed.",
  DESTROY_FAILED: "alchemy destroy failed; the stage is still there.",
  OUTPUT_UNREADABLE: "The stage's outputs could not be read after the deploy.",
});
const SENTENCES = { ...REFUSALS, ...STEP_SENTENCES };

const STAGE = /^pr-[1-9][0-9]{0,8}$/;
const URL_PATTERN = /^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9-]+\.workers\.dev$/;
const SHA = /^[0-9a-f]{40}$/;
const CODE = /^[A-Z][A-Z_]{1,39}$/;
const DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const REPOSITORY = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const SERVER = /^https:\/\/[a-z0-9.-]+$/;
const RUN_ID = /^[0-9]{1,20}$/;
const VERIFY = new Set(["passed", "failed", "not-run"]);

const keep = (value, pattern) => (typeof value === "string" && pattern.test(value) ? value : "");

/**
 * The comment body for one state. `facts` carries unchecked strings; each is checked here.
 * `state` is one of ready, verify-failed, deploy-failed, refused, removed, remove-failed.
 */
export function renderComment(facts) {
  const stage = keep(facts.stage, STAGE);
  const url = keep(facts.url, URL_PATTERN);
  const sha = keep(facts.sha, SHA);
  const code = keep(facts.code, CODE);
  const expires = keep(facts.tokenExpires, DATE);
  const runUrl =
    SERVER.test(String(facts.server)) &&
    REPOSITORY.test(String(facts.repository)) &&
    RUN_ID.test(String(facts.runId))
      ? `${facts.server}/${facts.repository}/actions/runs/${facts.runId}`
      : "";
  const artifact = stage === "" ? "" : `preview-verify-${stage}`;
  const sentence = SENTENCES[code] ?? "";
  const rows = [["Stage", stage === "" ? "(unknown)" : `\`${stage}\``]];
  const state = facts.state;
  let headline;
  if (state === "ready" || state === "verify-failed") {
    rows.push(["URL", url === "" ? "(none)" : url]);
    if (sha !== "") rows.push(["Commit", sha]);
    rows.push([
      "preview-verify",
      state === "ready"
        ? `passed (report in artifact \`${artifact}\`)`
        : `failed (report in artifact \`${artifact}\`; the Preview is still up)`,
    ]);
    headline = state === "ready" ? "Ready." : "Verify failed.";
  } else if (state === "deploy-failed") {
    if (sha !== "") rows.push(["Commit", sha]);
    rows.push(["Stopped at", code === "" ? "(unknown)" : `\`${code}\`: ${sentence}`]);
    headline = "Deploy failed. The next push deploys again.";
  } else if (state === "refused") {
    if (sha !== "") rows.push(["Commit", sha]);
    rows.push(["Refused", code === "" ? "(unknown)" : `\`${code}\`: ${sentence}`]);
    headline = "Refused. Nothing was deployed.";
  } else if (state === "removed") {
    rows.push([
      "Removed",
      facts.removed === "nothing" ? "nothing had been deployed" : "the stage was destroyed",
    ]);
    headline = "Removed.";
  } else if (state === "remove-failed") {
    rows.push(["Stopped at", code === "" ? "(unknown)" : `\`${code}\`: ${sentence}`]);
    headline = "Remove failed. The stage is still there; run the failed Remove Preview job again.";
  } else {
    throw new Error(`unknown comment state ${String(state)}`);
  }
  if (runUrl !== "") rows.push(["Run", runUrl]);
  const lines = ["## Preview", COMMENT_MARKER, "", headline, ""];
  if (expires !== "") {
    lines.push(
      `The Preview token expires on ${expires}; a person replaces it (docs/previews.md).`,
      "",
    );
  }
  lines.push(
    "| | |",
    "| --- | --- |",
    ...rows.map(([name, value]) => `| ${name} | ${value} |`),
    "",
  );
  return lines.join("\n");
}

/** Which state the jobs' results and outputs add up to, or `undefined` when neither job ran. */
export function stateFromJobs({ deploy, teardown }) {
  if (teardown.result !== undefined && teardown.result !== "skipped" && teardown.result !== "") {
    const removed = teardown.removed;
    if (removed === "yes" || removed === "nothing") {
      return { state: "removed", removed, code: "", tokenExpires: teardown.tokenExpires };
    }
    return {
      state: "remove-failed",
      code: teardown.stoppedAt,
      tokenExpires: teardown.tokenExpires,
    };
  }
  if (deploy.result === undefined || deploy.result === "skipped" || deploy.result === "") {
    return undefined;
  }
  const stoppedAt = keep(deploy.stoppedAt, CODE);
  if (stoppedAt !== "") {
    return {
      state: stoppedAt in REFUSALS ? "refused" : "deploy-failed",
      code: stoppedAt,
      tokenExpires: deploy.tokenExpires,
    };
  }
  const verify = VERIFY.has(deploy.verify) ? deploy.verify : "not-run";
  // The workflow ends a failed verification with `exit 1`, so the job result is "failure" while the
  // Preview is up: with no stop code and a failed verify, report the verification, not the deploy.
  if (
    deploy.result !== "success" &&
    !(verify === "failed" && keep(deploy.url, URL_PATTERN) !== "")
  ) {
    return { state: "deploy-failed", code: "DEPLOY_FAILED", tokenExpires: deploy.tokenExpires };
  }
  return {
    state: verify === "failed" ? "verify-failed" : "ready",
    url: deploy.url,
    tokenExpires: deploy.tokenExpires,
  };
}

/**
 * Creates or edits the Preview comment. `request(method, path, body)` resolves the parsed JSON.
 * Only a comment by {@link COMMENT_AUTHOR} with the marker on its second line is edited. A removal
 * never creates a comment.
 */
export async function upsertComment({ request, repository, number, body, create }) {
  const base = `/repos/${repository}/issues`;
  let found;
  for (let page = 1; page <= 20 && found === undefined; page += 1) {
    const comments = await request("GET", `${base}/${number}/comments?per_page=100&page=${page}`);
    if (!Array.isArray(comments)) throw new Error("the comment list was not a list");
    found = comments.find(
      (comment) =>
        comment?.user?.login === COMMENT_AUTHOR &&
        comment?.user?.type === "Bot" &&
        typeof comment.body === "string" &&
        comment.body.split("\n")[1] === COMMENT_MARKER,
    );
    if (comments.length < 100) break;
  }
  if (found !== undefined) {
    await request("PATCH", `${base}/comments/${found.id}`, { body });
    return "edited";
  }
  if (!create) return "none";
  await request("POST", `${base}/${number}/comments`, { body });
  return "created";
}

/** The jobs' outputs, as the workflow hands them over in the environment. */
function jobFacts(env, prefix) {
  const read = (name) => env[`${prefix}_${name}`];
  return {
    result: read("RESULT"),
    url: read("URL"),
    verify: read("VERIFY"),
    removed: read("REMOVED"),
    stoppedAt: read("STOPPED_AT"),
    tokenExpires: read("TOKEN_EXPIRES"),
    dryRun: read("DRY_RUN"),
  };
}

export async function main({ env, request, readFile, out }) {
  const event = JSON.parse(readFile(env.GITHUB_EVENT_PATH));
  const context = readPullRequestContext("github", { env, event });
  const deploy = jobFacts(env, "DEPLOY");
  const teardown = jobFacts(env, "TEARDOWN");
  const verdict = stateFromJobs({ deploy, teardown });
  if (verdict === undefined) {
    out("Neither job ran; no comment.");
    return 0;
  }
  const ran = verdict.state === "removed" || verdict.state === "remove-failed" ? teardown : deploy;
  const body = renderComment({
    ...verdict,
    stage: context.stage,
    sha: context.headSha,
    server: env.GITHUB_SERVER_URL,
    repository: env.GITHUB_REPOSITORY,
    runId: env.GITHUB_RUN_ID,
  });
  if (ran.dryRun === "true" || env.ACT === "true") {
    out(body);
    return 0;
  }
  if (!REPOSITORY.test(String(env.GITHUB_REPOSITORY)))
    throw new Error("GITHUB_REPOSITORY is not owner/name");
  const result = await upsertComment({
    request,
    repository: env.GITHUB_REPOSITORY,
    number: context.number,
    body,
    create: verdict.state !== "removed" && verdict.state !== "remove-failed",
  });
  out(`Preview comment ${result}.`);
  return 0;
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const token = process.env.GH_TOKEN;
  const request = async (method, path, body) => {
    const response = await fetch(`https://api.github.com${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status}`);
    return response.status === 204 ? undefined : response.json();
  };
  main({
    env: process.env,
    request,
    readFile: (path) => readFileSync(path, "utf8"),
    out: (line) => console.log(line),
  }).then(
    (code) => process.exit(code),
    (error) => {
      console.error(
        `FAILED: ${error instanceof Error ? error.message : "the comment step failed"}`,
      );
      process.exit(1);
    },
  );
}
