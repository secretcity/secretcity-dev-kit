// Review probes for pull request #15 (pull request Previews), round 1, at f5c28a9.
// A "FINDING" block asserts what the design note and record 0003 ask for, so it fails while the
// defect is there. A "HOLDS" block asserts a property the review checked; it should pass.
// Transcribed by the orchestrator from the reviewer's report; control characters in the stage list
// are written as escapes.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "vite-plus/test";
import { parse } from "yaml";
import { stateFromJobs } from "./pr-preview-comment.mjs";
import { EXIT, fixtureFetch, main } from "./pr-preview.mjs";
import {
  buildChildEnv,
  checkPreviewInputs,
  isPreviewStage,
  planNamesProblem,
  readPullRequestContext,
} from "./preview-stage.mjs";
import { environmentProblem } from "./infra-guard.mjs";
import { isPreviewRun, stageFromArgv } from "../../packages/app-worker/src/stack-stage.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (path) => readFileSync(`${ROOT}${path}`, "utf8");
const forge = parse(read("service.yaml")).forge ?? "github";
assert.ok(forge === "github" || forge === "gitlab");
// The kit exercises both hosts. A generated app must still provide its declared workflow.
const kit = existsSync(new URL("../../copier.yml", import.meta.url));
function readWorkflow(path) {
  const data = parse(read(path));
  assert.ok(data && typeof data === "object" && !Array.isArray(data), path);
  return data;
}
const github =
  kit || forge === "github" ? readWorkflow(".github/workflows/pr-preview.yml") : undefined;
const gitlab = kit || forge === "gitlab" ? readWorkflow(".gitlab-ci.yml") : undefined;
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const FAKE_TOKEN = "fake-token-value-for-review-15-probes-0123456789";
const URL_OK = "https://secretcity-dev-kit-pr-12.example-subdomain.workers.dev";
const fixturePath = (name) => `${ROOT}tooling/kit/fixtures/pr-preview/${name}`;

const realEnv = (event) => ({
  PATH: "/usr/bin",
  CI: "true",
  GITHUB_ACTIONS: "true",
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_EVENT_PATH: fixturePath(event),
  GITHUB_REPOSITORY_ID: "123456789",
  GITHUB_OUTPUT: "/outputs",
  PREVIEW_CLOUDFLARE_API_TOKEN: FAKE_TOKEN,
  PREVIEW_CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
});

/** `alchemy state read` of the stage finds rows; of `/output` it answers `outputRead`. */
function world(outputRead) {
  const calls = { run: [], out: [], err: [], outputs: "" };
  const answer = fixtureFetch(
    JSON.parse(read("tooling/kit/fixtures/pr-preview/cloudflare-ok.json")),
    8,
  );
  const deps = {
    fetch: (url, init) => answer(url, init),
    run(invocation, options = {}) {
      calls.run.push({ ...invocation, capture: options.capture === true });
      if (invocation.args.includes("state") && invocation.args.includes("read")) {
        const path = invocation.args[invocation.args.indexOf("read") + 1];
        if (path.endsWith("/output")) return outputRead;
        return {
          status: 0,
          stdout: JSON.stringify({ "secretcity-dev-kit/pr-12/Web": {} }),
          stderr: "",
        };
      }
      return { status: 0 };
    },
    readFile: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
    appendFile: (_path, text) => {
      calls.outputs += text;
    },
    writeFile: () => {},
    now: () => new Date("2026-12-04T00:00:00Z"),
    out: (line) => calls.out.push(line),
    err: (line) => calls.err.push(line),
    expectedStoreVersion: () => 8,
  };
  return { deps, calls };
}

describe("FINDING 1: an output read that is not JSON skips the owner check", () => {
  for (const stdout of [
    "previewOwner: github:999#12\nurl: https://x.workers.dev",
    "[12:00:00.000] WARN: alchemy 2.0.0-beta.87 is available",
    '{"previewOwner": "github:999#12", "url": ',
  ]) {
    it(`teardown refuses STATE_UNREADABLE and destroys nothing (${JSON.stringify(stdout.slice(0, 24))})`, async () => {
      const w = world({ status: 0, stdout, stderr: "" });
      const code = await main({
        argv: ["teardown"],
        env: realEnv("github-closed-unmerged.json"),
        root: ROOT,
        deps: w.deps,
      });
      assert.equal(
        w.calls.run.some((c) => c.args.includes("destroy")),
        false,
      );
      assert.equal(code, EXIT.refused);
      assert.match(w.calls.outputs, /^stopped-at=STATE_UNREADABLE$/m);
    });
  }
  it("deploy refuses too, before alchemy deploy", async () => {
    const w = world({ status: 0, stdout: "not json", stderr: "" });
    const code = await main({
      argv: ["deploy"],
      env: realEnv("github-synchronize.json"),
      root: ROOT,
      deps: w.deps,
    });
    assert.equal(
      w.calls.run.some((c) => c.args.includes("deploy")),
      false,
    );
    assert.equal(code, EXIT.refused);
  });
});

describe("FINDING 2: a failed preview-verify is reported as Deploy failed", () => {
  if (github) {
    it("the GitHub job fails when verification fails", () => {
      const last = github.jobs.deploy.steps.at(-1);
      assert.equal(last.if, "steps.verify.outcome == 'failure'");
      assert.equal(last.run, "exit 1");
    });
  }
  if (gitlab) {
    it("GitLab finishes with the verifier and propagates its failure", () => {
      const job = gitlab["preview:deploy"];
      for (const source of [job, job.rules[0]]) {
        assert.ok(source.allow_failure === undefined || source.allow_failure === false);
      }
      assert.equal(
        job.script.at(-1),
        'env -u PREVIEW_CLOUDFLARE_API_TOKEN pnpm exec vp -C apps/web run preview:verify -- --out "$CI_PROJECT_DIR/preview-verify" --json',
      );
    });
  }
  it("the comment says Verify failed and keeps the URL", () => {
    const verdict = stateFromJobs({
      deploy: { result: "failure", verify: "failed", url: URL_OK, stoppedAt: "", tokenExpires: "" },
      teardown: { result: "skipped" },
    });
    assert.equal(verdict.state, "verify-failed");
    assert.equal(verdict.url, URL_OK);
  });
});

describe("FINDING 3: the plan name guard passes any row with no name prop", () => {
  it("an account singleton (the workers.dev subdomain) is refused", () => {
    const row = {
      fqn: "secretcity-dev-kit/pr-12/Subdomain",
      type: "Cloudflare.Workers.Subdomain",
      action: "create",
      props: { subdomain: "my-team" },
    };
    assert.notEqual(planNamesProblem([row], "pr-12"), "");
  });
  it("a row that targets another Worker by scriptName is refused", () => {
    const row = {
      fqn: "secretcity-dev-kit/pr-12/Cron",
      type: "Cloudflare.Workers.CronEventSource",
      action: "create",
      props: { scriptName: "alchemy-state-store", schedule: "* * * * *" },
    };
    assert.notEqual(planNamesProblem([row], "pr-12"), "");
  });
});

describe("FINDING 4: Preview jobs check their source before exposing credentials", () => {
  if (github) {
    it("teardown excludes Dependabot's pull requests", () => {
      assert.match(github.jobs.teardown.if, /dependabot|49699333/);
    });
    it("deploy excludes them by the pull request's author, not the triggering actor", () => {
      assert.match(github.jobs.deploy.if, /pull_request\.user\.(id|login)|49699333/);
    });
  }
  if (gitlab) {
    for (const name of ["preview:deploy", "preview:teardown"]) {
      it(name + " accepts only merge requests from this project", () => {
        const { rules } = gitlab[name];
        assert.equal(rules.length, 1);
        assert.equal(
          rules[0].if,
          '$CI_PIPELINE_SOURCE == "merge_request_event" && $CI_MERGE_REQUEST_SOURCE_PROJECT_ID == $CI_PROJECT_ID && $PREVIEW_CLOUDFLARE_ACCOUNT_ID',
        );
      });
    }
  }
});

describe("FINDING 5 (low): the guarded production commands do not refuse KIT_PREVIEW_OWNER", () => {
  it("environmentProblem names KIT_PREVIEW_OWNER", () => {
    const problem = environmentProblem({
      env: { KIT_PREVIEW_OWNER: "github:1#1" },
      stdinIsTTY: true,
      stdoutIsTTY: true,
    });
    assert.match(String(problem), /KIT_PREVIEW_OWNER/);
  });
});

describe("HOLDS: stage names the note did not list", () => {
  for (const stage of [
    "pr-1\r",
    "pr-1 ",
    "pr-1\u0085",
    "pr-1‎",
    "pr-1 ",
    "pr-1/..",
    "pr-1/../prod",
    "pr-1 ",
    "pr-01",
    "pr-١",
    "pr-1\n",
    "pr-1́",
  ]) {
    it(`refuses ${JSON.stringify(stage)}`, () => assert.equal(isPreviewStage(stage), false));
  }
  it("accepts pr-1 and pr-999999999 only", () => {
    assert.equal(isPreviewStage("pr-1"), true);
    assert.equal(isPreviewStage("pr-999999999"), true);
    assert.equal(isPreviewStage("pr-1000000000"), false);
  });
});

describe("HOLDS: the event's number wins", () => {
  it("a top-level number or a branch named pr-99 does not move the stage", () => {
    const event = JSON.parse(read("tooling/kit/fixtures/pr-preview/github-opened.json"));
    event.number = 99;
    event.pull_request.head.ref = "pr-99";
    const context = readPullRequestContext("github", {
      env: { GITHUB_EVENT_NAME: "pull_request", GITHUB_REPOSITORY_ID: "123456789" },
      event,
    });
    assert.equal(context.stage, "pr-12");
  });
  it("a head repo id given as a string is a fork", () => {
    const event = JSON.parse(read("tooling/kit/fixtures/pr-preview/github-opened.json"));
    event.pull_request.head.repo.id = "123456789";
    assert.throws(
      () => readPullRequestContext("github", { env: { GITHUB_EVENT_NAME: "pull_request" }, event }),
      (error) => error.code === "FORK",
    );
  });
});

describe("HOLDS: a Preview run is told apart from production as the stack loads", () => {
  it("the Alchemy children always carry the owner and the preview token", () => {
    const env = buildChildEnv({
      ambientEnv: {
        PATH: "/usr/bin",
        KIT_PREVIEW_OWNER: "",
        CLOUDFLARE_API_TOKEN: "production-token",
      },
      token: FAKE_TOKEN,
      variables: { previewAccountId: ACCOUNT },
      context: { owner: "github:123456789#12" },
    });
    assert.equal(env.CLOUDFLARE_API_TOKEN, FAKE_TOKEN);
    assert.equal(isPreviewRun({ argv: ["node", "pr-preview-plan.mjs", "pr-12"], env }), true);
  });
  it("a production command line with no owner is not a Preview run", () => {
    for (const owner of [undefined, "", " ", " ", "\t\n"]) {
      assert.equal(
        isPreviewRun({
          argv: ["node", "infra.mjs", "apply", "abcdefabcdef"],
          env: { KIT_PREVIEW_OWNER: owner },
        }),
        false,
      );
    }
    assert.equal(stageFromArgv(["deploy", "--stage", "prod", "--stage", "pr-1"]), "prod");
  });
});

describe("HOLDS: the phases refuse a fact that was not gathered", () => {
  const input = {
    stage: "pr-12",
    stackId: "secretcity-dev-kit",
    context: { number: 12, owner: "github:123456789#12", action: "deploy" },
    variables: { previewAccountId: ACCOUNT },
    token: FAKE_TOKEN,
    stateBackend: "cloudflare",
    stateStore: { backend: "cloudflare", workerName: "alchemy-state-store" },
    ambientEnv: {},
    now: new Date("2026-12-04T00:00:00Z"),
  };
  it("token phase without Cloudflare's answers", () =>
    assert.throws(
      () => checkPreviewInputs(input, "token"),
      (e) => e.code === "CLOUDFLARE_UNREADABLE",
    ));
  it("a store with a domain is refused", () =>
    assert.throws(
      () =>
        checkPreviewInputs(
          {
            ...input,
            stateStore: {
              backend: "cloudflare",
              workerName: "alchemy-state-store",
              domain: "state.example.com",
            },
          },
          "precheck",
        ),
      (e) => e.code === "STATE_STORE_NOT_PREVIEW_DEFAULT",
    ));
});
