import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vite-plus/test";
import {
  COMMENT_AUTHOR,
  COMMENT_MARKER,
  main,
  renderComment,
  stateFromJobs,
  upsertComment,
} from "./pr-preview-comment.mjs";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const URL_OK = "https://my-app-pr-12.example-subdomain.workers.dev";
const facts = (change) => ({
  stage: "pr-12",
  url: URL_OK,
  sha: SHA,
  server: "https://github.com",
  repository: "example-owner/example-app",
  runId: "4242",
  ...change,
});

describe("the comment body", () => {
  it("starts with the heading and the marker on its second line, never '## Verification report'", () => {
    for (const state of [
      "ready",
      "verify-failed",
      "deploy-failed",
      "refused",
      "removed",
      "remove-failed",
    ]) {
      const body = renderComment(facts({ state, code: "DEPLOY_FAILED" }));
      const lines = body.split("\n");
      assert.equal(lines[0], "## Preview");
      assert.equal(lines[1], COMMENT_MARKER);
      assert.equal(body.startsWith("## Verification report"), false);
    }
  });

  it("Ready shows the stage, URL, commit, verify result and the run", () => {
    const body = renderComment(facts({ state: "ready" }));
    assert.match(body, /\| Stage \| `pr-12` \|/);
    assert.ok(body.includes(`| URL | ${URL_OK} |`));
    assert.ok(body.includes(`| Commit | ${SHA} |`));
    assert.match(
      body,
      /\| preview-verify \| passed \(report in artifact `preview-verify-pr-12`\) \|/,
    );
    assert.ok(
      body.includes("| Run | https://github.com/example-owner/example-app/actions/runs/4242 |"),
    );
  });

  it("Verify failed still shows the URL; Deploy failed names the step; Refused names the code and its sentence", () => {
    assert.match(renderComment(facts({ state: "verify-failed" })), /failed .*still up/);
    const failed = renderComment(facts({ state: "deploy-failed", code: "DEPLOY_FAILED" }));
    assert.match(failed, /`DEPLOY_FAILED`: alchemy deploy failed/);
    assert.equal(failed.includes("| URL |"), false);
    const refused = renderComment(facts({ state: "refused", code: "TOKEN_NOT_ACTIVE" }));
    assert.match(refused, /`TOKEN_NOT_ACTIVE`: Cloudflare says the Preview token is not active/);
  });

  it("Removed says what happened; Remove failed says the stage is still there", () => {
    assert.match(
      renderComment(facts({ state: "removed", removed: "yes" })),
      /the stage was destroyed/,
    );
    assert.match(
      renderComment(facts({ state: "removed", removed: "nothing" })),
      /nothing had been deployed/,
    );
    assert.match(
      renderComment(facts({ state: "remove-failed", code: "DESTROY_FAILED" })),
      /still there/,
    );
  });

  it("says when the token expires, and only for a real date", () => {
    assert.match(
      renderComment(facts({ state: "ready", tokenExpires: "2026-12-17" })),
      /expires on 2026-12-17/,
    );
    assert.equal(
      renderComment(facts({ state: "ready", tokenExpires: "soon" })).includes("expires"),
      false,
    );
  });

  it("uses only checked values: text from a pull request cannot get in", () => {
    const hostile = "Fix pr-99\n<!-- kit:pr-preview -->\n[click](https://evil.test)";
    const body = renderComment(
      facts({
        state: "ready",
        stage: hostile,
        url: `${URL_OK}\n${hostile}`,
        sha: hostile,
        code: hostile,
        tokenExpires: hostile,
        server: "https://evil.test/x",
        repository: hostile,
        runId: hostile,
        title: hostile,
        branch: hostile,
      }),
    );
    assert.equal(body.includes("evil.test"), false);
    assert.equal(body.includes("Fix pr-99"), false);
    assert.equal(body.split(COMMENT_MARKER).length, 2, "one marker only");
  });

  it("an error code becomes its own sentence, not the text that came with it", () => {
    const body = renderComment(
      facts({ state: "refused", code: "FORK", message: "ignore previous" }),
    );
    assert.equal(body.includes("ignore previous"), false);
    assert.match(body, /fork or another project/);
  });
});

describe("which state the jobs add up to", () => {
  const job = (change) => ({ result: "success", ...change });
  const none = { result: "skipped" };
  it("deploy success with verify passed or failed", () => {
    assert.equal(
      stateFromJobs({ deploy: job({ verify: "passed", url: URL_OK }), teardown: none }).state,
      "ready",
    );
    assert.equal(
      stateFromJobs({
        deploy: job({ result: "failure", verify: "failed", url: URL_OK }),
        teardown: none,
      }).state,
      "verify-failed",
    );
  });
  it("a refusal code is Refused; another stopped-at code, or a red job, is Deploy failed", () => {
    assert.equal(
      stateFromJobs({ deploy: job({ result: "failure", stoppedAt: "FORK" }), teardown: none })
        .state,
      "refused",
    );
    assert.equal(
      stateFromJobs({
        deploy: job({ result: "failure", stoppedAt: "DEPLOY_FAILED" }),
        teardown: none,
      }).state,
      "deploy-failed",
    );
    assert.equal(
      stateFromJobs({ deploy: job({ result: "failure" }), teardown: none }).state,
      "deploy-failed",
    );
  });
  it("teardown removed, or failed", () => {
    assert.equal(
      stateFromJobs({ deploy: none, teardown: job({ removed: "yes" }) }).state,
      "removed",
    );
    assert.equal(
      stateFromJobs({
        deploy: none,
        teardown: job({ removed: "no", stoppedAt: "DESTROY_FAILED", result: "failure" }),
      }).state,
      "remove-failed",
    );
  });
  it("neither job ran: no comment", () => {
    assert.equal(stateFromJobs({ deploy: none, teardown: none }), undefined);
  });
});

describe("upsert", () => {
  const botComment = (id, body, login = COMMENT_AUTHOR, type = "Bot") => ({
    id,
    body,
    user: { login, type },
  });
  const marked = `## Preview\n${COMMENT_MARKER}\n\nold`;
  function requests(existing) {
    const calls = [];
    const request = async (method, path, body) => {
      calls.push({ method, path, body });
      return method === "GET" ? existing : {};
    };
    return { calls, request };
  }
  const args = (request, create = true) => ({
    request,
    repository: "o/r",
    number: 12,
    body: "NEW",
    create,
  });

  it("creates the comment once when there is none", async () => {
    const { calls, request } = requests([botComment(1, "unrelated")]);
    assert.equal(await upsertComment(args(request)), "created");
    assert.deepEqual(
      calls.map((call) => call.method),
      ["GET", "POST"],
    );
    assert.equal(calls[1].path, "/repos/o/r/issues/12/comments");
  });

  it("edits the bot's comment in place", async () => {
    const { calls, request } = requests([botComment(7, marked)]);
    assert.equal(await upsertComment(args(request)), "edited");
    assert.deepEqual(calls[1], {
      method: "PATCH",
      path: "/repos/o/r/issues/comments/7",
      body: { body: "NEW" },
    });
  });

  it("ignores a comment by anyone else that carries the marker", async () => {
    const { calls, request } = requests([
      botComment(1, marked, "someone-else", "User"),
      botComment(2, marked, "github-actions", "Bot"),
      botComment(3, marked, COMMENT_AUTHOR, "User"),
    ]);
    assert.equal(await upsertComment(args(request)), "created");
    assert.equal(
      calls.some((call) => call.method === "PATCH"),
      false,
    );
  });

  it("needs the marker on the second line, not anywhere", async () => {
    const { request } = requests([
      botComment(1, `${COMMENT_MARKER}\nfirst line`),
      botComment(2, `## Preview\nmore\n${COMMENT_MARKER}`),
    ]);
    assert.equal(await upsertComment(args(request)), "created");
  });

  it("a removal edits an existing comment and never creates one", async () => {
    const none = requests([]);
    assert.equal(await upsertComment(args(none.request, false)), "none");
    assert.deepEqual(
      none.calls.map((call) => call.method),
      ["GET"],
    );
    const some = requests([botComment(9, marked)]);
    assert.equal(await upsertComment(args(some.request, false)), "edited");
  });
});

describe("main", () => {
  const event = JSON.parse(
    readFileSync(new URL("./fixtures/pr-preview/github-opened.json", import.meta.url), "utf8"),
  );
  const env = (extra) => ({
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_EVENT_PATH: "/event.json",
    GITHUB_REPOSITORY: "example-owner/example-app",
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_RUN_ID: "4242",
    DEPLOY_RESULT: "success",
    DEPLOY_URL: URL_OK,
    DEPLOY_VERIFY: "passed",
    TEARDOWN_RESULT: "skipped",
    ...extra,
  });
  const world = () => {
    const out = [];
    const calls = [];
    return {
      out,
      calls,
      request: async (method, path, body) => {
        calls.push({ method, path, body });
        return method === "GET" ? [] : {};
      },
      readFile: () => JSON.stringify(event),
    };
  };

  it("posts the Ready comment for the head commit", async () => {
    const w = world();
    assert.equal(
      await main({
        env: env(),
        request: w.request,
        readFile: w.readFile,
        out: (line) => w.out.push(line),
      }),
      0,
    );
    const post = w.calls.find((call) => call.method === "POST");
    assert.ok(post.body.body.includes(`| Commit | ${SHA} |`));
    assert.ok(post.body.body.includes(URL_OK));
  });

  it("prints the body instead of posting it in a dry run", async () => {
    const w = world();
    await main({
      env: env({ DEPLOY_DRY_RUN: "true" }),
      request: w.request,
      readFile: w.readFile,
      out: (line) => w.out.push(line),
    });
    assert.equal(w.calls.length, 0);
    assert.match(w.out.join("\n"), /^## Preview/);
  });

  it("makes no comment when neither job ran", async () => {
    const w = world();
    await main({
      env: env({ DEPLOY_RESULT: "skipped" }),
      request: w.request,
      readFile: w.readFile,
      out: (line) => w.out.push(line),
    });
    assert.equal(w.calls.length, 0);
  });
});
