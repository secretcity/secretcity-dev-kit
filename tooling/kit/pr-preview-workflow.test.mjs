// Static rules for the Preview workflow and its GitLab twin (docs/design/pr-previews.md, "Injection
// into a shell", "Triggers, forks"). Each rule is tested against the real file (no problem) and
// against planted bad copies (the rule fires).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { describe, it } from "vite-plus/test";
import { parse } from "yaml";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
// A copy made from the kit keeps one code host's CI file only (copier.yml `forge`), so each half of
// this file runs only where its file is.
const has = (path) => existsSync(new URL(`../../${path}`, import.meta.url));
const hasWorkflow = has(".github/workflows/pr-preview.yml");
const hasGitlab = has(".gitlab-ci.yml");
const WORKFLOW = hasWorkflow ? read(".github/workflows/pr-preview.yml") : "";
const GITLAB = hasGitlab ? read(".gitlab-ci.yml") : "";

const FORBIDDEN_EXPRESSIONS = [
  "github.event.pull_request.title",
  "github.event.pull_request.body",
  "github.event.pull_request.head.ref",
  "github.event.pull_request.head.label",
  "github.event.pull_request.user.login",
  "github.head_ref",
  "github.event.head_commit",
  "github.event.comment",
];
const FORBIDDEN_GITLAB = [
  "CI_MERGE_REQUEST_TITLE",
  "CI_MERGE_REQUEST_DESCRIPTION",
  "CI_COMMIT_REF_NAME",
  "CI_COMMIT_BRANCH",
  "CI_MERGE_REQUEST_SOURCE_BRANCH_NAME",
  "CI_COMMIT_MESSAGE",
  "CI_COMMIT_TITLE",
];

/** Every string value in a parsed document, with its path. */
function* strings(value, path = []) {
  if (typeof value === "string") yield [path, value];
  else if (Array.isArray(value))
    for (const [i, item] of value.entries()) yield* strings(item, [...path, i]);
  else if (value !== null && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) yield* strings(item, [...path, key]);
  }
}

/** The problems in a workflow's text; an empty list means it keeps every rule. */
export function workflowProblems(text) {
  const problems = [];
  const workflow = parse(text);
  const triggers = Object.keys(workflow.on ?? {});
  if (triggers.length !== 1 || triggers[0] !== "pull_request") {
    problems.push(`triggers must be pull_request only, got ${triggers.join(", ")}`);
  }
  if (JSON.stringify(workflow.permissions) !== "{}")
    problems.push("workflow permissions must be {}");
  if (
    workflow.concurrency?.group !== "pr-preview-${{ github.event.pull_request.number }}" ||
    workflow.concurrency?.["cancel-in-progress"] !== false
  ) {
    problems.push("concurrency must be per pull request with cancel-in-progress: false");
  }
  for (const expression of FORBIDDEN_EXPRESSIONS) {
    if (text.includes(expression)) problems.push(`refers to ${expression}`);
  }
  for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
    if (job.environment !== undefined && job.permissions?.["pull-requests"] === "write") {
      problems.push(`job ${name} has an environment and pull-requests: write`);
    }
    for (const [index, step] of (job.steps ?? []).entries()) {
      const where = `${name} step ${index}`;
      if (typeof step.run === "string" && step.run.includes("${{")) {
        problems.push(`${where}: an expression inside a run block`);
      }
      if (typeof step.uses === "string") {
        if (!/@[0-9a-f]{40}(\s|$)/.test(step.uses))
          problems.push(`${where}: ${step.uses} is not pinned to a commit`);
        if (
          step.uses.startsWith("actions/checkout@") &&
          step.with?.["persist-credentials"] !== false
        ) {
          problems.push(`${where}: checkout without persist-credentials: false`);
        }
      }
    }
  }
  // Secrets: only in the env of steps `stage` and `verify`; the Cloudflare token only in `stage`.
  for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
    for (const [path, value] of strings(job)) {
      if (!value.includes("secrets.")) continue;
      const stepIndex = path[0] === "steps" ? path[1] : undefined;
      const step = stepIndex === undefined ? undefined : job.steps[stepIndex];
      const inEnv = path[0] === "steps" && path[2] === "env";
      if (!inEnv || (step.id !== "stage" && step.id !== "verify")) {
        problems.push(`${name}: secrets used outside the env of step stage or verify`);
      }
      if (value.includes("secrets.PREVIEW_CLOUDFLARE_API_TOKEN") && step?.id !== "stage") {
        problems.push(`${name}: the Cloudflare token outside step stage`);
      }
    }
  }
  return problems;
}

describe.skipIf(!hasWorkflow)("the Preview workflow", () => {
  it("keeps every rule", () => assert.deepEqual(workflowProblems(WORKFLOW), []));

  describe("triggers", () => {
    it("is pull_request only", () => {
      assert.deepEqual(Object.keys(parse(WORKFLOW).on), ["pull_request"]);
      assert.equal(
        /pull_request_target|workflow_run|issue_comment|workflow_dispatch|schedule:/.test(
          WORKFLOW.split("\n")
            .filter((line) => !line.trim().startsWith("#"))
            .join("\n"),
        ),
        false,
      );
    });
    it("fails a planted pull_request_target or workflow_run trigger", () => {
      for (const trigger of [
        "pull_request_target",
        "workflow_run",
        "issue_comment",
        "push",
        "workflow_dispatch",
      ]) {
        const bad = WORKFLOW.replace("on:\n  pull_request:", `on:\n  ${trigger}:\n  pull_request:`);
        assert.notDeepEqual(workflowProblems(bad), [], trigger);
      }
    });
    it("runs a deploy or a removal only for a branch of this repository, with the account variable set", () => {
      const jobs = parse(WORKFLOW).jobs;
      for (const name of ["deploy", "teardown"]) {
        const condition = jobs[name].if.replace(/\s+/g, " ");
        assert.ok(
          condition.includes("github.event.pull_request.head.repo.full_name == github.repository"),
          name,
        );
        assert.ok(condition.includes("vars.PREVIEW_CLOUDFLARE_ACCOUNT_ID != ''"), name);
        // Dependabot's fixed account id, on the pull request's author: not the triggering actor.
        assert.ok(condition.includes("github.event.pull_request.user.id != 49699333"), name);
        assert.ok(!condition.includes("github.actor"), name);
      }
      assert.ok(jobs.deploy.if.includes("github.event.action != 'closed'"));
      assert.ok(jobs.teardown.if.includes("github.event.action == 'closed'"));
      assert.ok(
        jobs.comment.if.includes(
          "github.event.pull_request.head.repo.full_name == github.repository",
        ),
      );
    });
  });

  describe("no expressions in run blocks", () => {
    it("fails a planted title in a run block", () => {
      const bad = WORKFLOW.replace(
        "run: pnpm install --frozen-lockfile",
        'run: echo "${{ github.event.pull_request.title }}"',
      );
      const problems = workflowProblems(bad);
      assert.ok(
        problems.some((p) => p.includes("expression inside a run block")),
        problems.join("; "),
      );
      assert.ok(problems.some((p) => p.includes("pull_request.title")));
    });
    it("fails a planted head ref in env", () => {
      const bad = WORKFLOW.replace(
        "CHROME_PATH: /usr/bin/google-chrome",
        'CHROME_PATH: /usr/bin/google-chrome\n          BRANCH: "${{ github.head_ref }}"',
      );
      assert.ok(workflowProblems(bad).some((p) => p.includes("github.head_ref")));
    });
    it("fails each other forbidden reference", () => {
      for (const expression of FORBIDDEN_EXPRESSIONS) {
        const bad = WORKFLOW.replace(
          "CHROME_PATH: /usr/bin/google-chrome",
          `CHROME_PATH: /usr/bin/google-chrome\n          X: "\${{ ${expression} }}"`,
        );
        assert.ok(
          workflowProblems(bad).some((p) => p.includes(expression)),
          expression,
        );
      }
    });
    it("fails an expression in a run block of any step", () => {
      const bad = WORKFLOW.replace("run: exit 1", 'run: echo "${{ needs.x.outputs.y }}"');
      assert.ok(workflowProblems(bad).some((p) => p.includes("run block")));
    });
  });

  describe("secrets", () => {
    it("fails a secret in another step or at job level", () => {
      const inInstall = WORKFLOW.replace(
        "run: pnpm install --frozen-lockfile",
        "run: pnpm install --frozen-lockfile\n        env:\n          X: ${{ secrets.PREVIEW_CLOUDFLARE_API_TOKEN }}",
      );
      assert.ok(workflowProblems(inInstall).some((p) => p.includes("secrets used outside")));
      const jobLevel = WORKFLOW.replace(
        "    environment: pr-preview\n    permissions:\n      contents: read\n    outputs:\n      url:",
        "    environment: pr-preview\n    env:\n      T: ${{ secrets.PREVIEW_CLOUDFLARE_API_TOKEN }}\n    permissions:\n      contents: read\n    outputs:\n      url:",
      );
      assert.ok(workflowProblems(jobLevel).some((p) => p.includes("secrets used outside")));
    });
    it("fails the Cloudflare token in the verify step", () => {
      const bad = WORKFLOW.replace(
        "CHROME_PATH: /usr/bin/google-chrome",
        "CHROME_PATH: /usr/bin/google-chrome\n          T: ${{ secrets.PREVIEW_CLOUDFLARE_API_TOKEN }}",
      );
      assert.ok(
        workflowProblems(bad).some((p) => p.includes("Cloudflare token outside step stage")),
      );
    });
    it("holds the token in step stage only, and the client secret in step verify only", () => {
      const jobs = parse(WORKFLOW).jobs;
      const holders = (secret) =>
        Object.entries(jobs).flatMap(([name, job]) =>
          (job.steps ?? [])
            .filter((step) => JSON.stringify(step.env ?? {}).includes(`secrets.${secret}`))
            .map((step) => `${name}.${step.id}`),
        );
      assert.deepEqual(holders("PREVIEW_CLOUDFLARE_API_TOKEN"), ["deploy.stage", "teardown.stage"]);
      assert.deepEqual(holders("PREVIEW_VERIFIER_CLIENT_SECRET"), ["deploy.verify"]);
      assert.equal(WORKFLOW.includes("secrets.CLOUDFLARE"), false);
    });
    it("the comment job has no Cloudflare secret", () => {
      const comment = parse(WORKFLOW).jobs.comment;
      assert.equal(JSON.stringify(comment).includes("secrets."), false);
      assert.equal(comment.environment, undefined);
    });
  });

  describe("actions and permissions", () => {
    it("fails an action that is not pinned, or a checkout that keeps credentials", () => {
      const unpinned = WORKFLOW.replace(
        /actions\/setup-node@[0-9a-f]{40}/,
        "actions/setup-node@v4",
      );
      assert.ok(workflowProblems(unpinned).some((p) => p.includes("not pinned")));
      const keeps = WORKFLOW.replace("persist-credentials: false", "persist-credentials: true");
      assert.ok(workflowProblems(keeps).some((p) => p.includes("persist-credentials")));
    });
    it("fails workflow-level permissions other than {}, and write on a job with an environment", () => {
      assert.notDeepEqual(
        workflowProblems(WORKFLOW.replace("permissions: {}", "permissions:\n  contents: read")),
        [],
      );
      const bad = WORKFLOW.replace(
        "    environment: pr-preview\n    permissions:\n      contents: read\n    outputs:\n      url:",
        "    environment: pr-preview\n    permissions:\n      contents: read\n      pull-requests: write\n    outputs:\n      url:",
      );
      assert.ok(workflowProblems(bad).some((p) => p.includes("pull-requests: write")));
    });
    it("gives the comment job pull-requests: write and the deploy jobs contents: read only", () => {
      const jobs = parse(WORKFLOW).jobs;
      assert.deepEqual(jobs.comment.permissions, { contents: "read", "pull-requests": "write" });
      assert.deepEqual(jobs.deploy.permissions, { contents: "read" });
      assert.deepEqual(jobs.teardown.permissions, { contents: "read" });
    });
    it("checks out the head commit, not the merge ref", () => {
      for (const job of Object.values(parse(WORKFLOW).jobs)) {
        const checkout = job.steps.find((step) => step.uses?.startsWith("actions/checkout@"));
        assert.equal(checkout.with.ref, "${{ github.event.pull_request.head.sha }}");
      }
    });
  });

  describe("concurrency", () => {
    it("is per pull request and never cancels a running deploy", () => {
      const { concurrency } = parse(WORKFLOW);
      assert.equal(concurrency.group, "pr-preview-${{ github.event.pull_request.number }}");
      assert.equal(concurrency["cancel-in-progress"], false);
    });
    it("fails a planted cancel-in-progress: true", () => {
      assert.notDeepEqual(
        workflowProblems(WORKFLOW.replace("cancel-in-progress: false", "cancel-in-progress: true")),
        [],
      );
    });
  });

  describe("verify step", () => {
    it("comes after stage, takes the validated URL, and has no Cloudflare token", () => {
      const steps = parse(WORKFLOW).jobs.deploy.steps;
      const stage = steps.findIndex((step) => step.id === "stage");
      const verify = steps.findIndex((step) => step.id === "verify");
      assert.ok(stage >= 0 && verify > stage);
      assert.equal(steps[verify].env.PREVIEW_URL, "${{ steps.stage.outputs.url }}");
      assert.equal(steps[verify].env.CHROME_PATH, "/usr/bin/google-chrome");
      assert.equal(JSON.stringify(steps[verify]).includes("PREVIEW_CLOUDFLARE_API_TOKEN"), false);
      assert.ok(steps[verify].if.includes("steps.stage.outputs.dry-run != 'true'"));
      assert.match(steps[verify].run, /preview:verify/);
    });
    it("uploads the report as preview-verify-pr-<n>, always", () => {
      const upload = parse(WORKFLOW).jobs.deploy.steps.find((step) =>
        step.uses?.startsWith("actions/upload-artifact@"),
      );
      assert.equal(upload.with.name, "preview-verify-pr-${{ github.event.pull_request.number }}");
      assert.equal(upload.if, "always()");
    });
    it("the stage steps run the script with deploy and teardown", () => {
      const jobs = parse(WORKFLOW).jobs;
      assert.equal(
        jobs.deploy.steps.find((s) => s.id === "stage").run,
        "pnpm exec vp run pr-preview -- deploy",
      );
      assert.equal(
        jobs.teardown.steps.find((s) => s.id === "stage").run,
        "pnpm exec vp run pr-preview -- teardown",
      );
    });
  });

  describe("the comment job", () => {
    it("runs the comment script, installs nothing and gets the jobs' outputs", () => {
      const steps = parse(WORKFLOW).jobs.comment.steps;
      assert.equal(
        steps.some((step) => /pnpm|npm|install/.test(step.run ?? "")),
        false,
      );
      const post = steps.at(-1);
      assert.equal(post.run, "node tooling/kit/pr-preview-comment.mjs");
      assert.equal(post.env.GH_TOKEN, "${{ github.token }}");
    });
  });

  it("the stack gives a Preview run the default state store, never service.yaml's", () => {
    const stack = read("alchemy.run.ts");
    assert.match(stack, /const previewRun = isPreviewRun\(/);
    // The choice leaves out workerName and domain in a Preview, Cloudflare.state takes only the
    // choice, and the stack reports the choice for the plan check.
    assert.match(stack, /const chosenStateStore[^=]*=[\s\S]*?\.\.\.\(previewRun\s*\?\s*\{\}/);
    assert.match(stack, /Cloudflare\.state\(\{\s*\.\.\.\(chosenStateStore\.workerName/);
    assert.match(stack, /export const stackSettings = \{[^}]*\bchosenStateStore\b[^}]*\}/);
  });

  it("the stack does not use Cloudflare's Worker Previews beta (no preview-of)", () => {
    const stack = read("alchemy.run.ts");
    assert.equal(/\bpreview\s*:\s*\{\s*of\b/.test(stack), false);
    assert.equal(/previews?\s*:\s*\{[^}]*\bof\s*:/.test(stack), false);
    assert.match(stack, /workerNameFor\(kind, stackName, stage\)/);
  });
});

describe("docs list the token", () => {
  const docs = read("docs/previews.md");
  it("names the token, its four permissions, its lifetime and its kind", () => {
    assert.match(docs, /pr-previews-ci-<repository>/);
    assert.match(docs, /Workers Scripts Edit, D1 Edit, Account Settings Read, Secrets Store Read/);
    assert.match(docs, /90 days/);
    assert.match(docs, /Account API token/);
    assert.match(docs, /PREVIEW_CLOUDFLARE_API_TOKEN/);
  });
  it.skipIf(!hasWorkflow)("lists every variable and secret the workflow reads", () => {
    const names = new Set([...WORKFLOW.matchAll(/(?:secrets|vars)\.([A-Z_]+)/g)].map((m) => m[1]));
    names.delete("KIT_PREVIEW_FIXTURE");
    for (const name of names) assert.ok(docs.includes(name), `${name} is in docs/previews.md`);
  });
});

describe.skipIf(!hasGitlab)("the GitLab twin", () => {
  const jobs = parse(GITLAB) ?? {};
  it("pins the job image by digest on both Preview jobs", () => {
    for (const name of ["preview:deploy", "preview:teardown"]) {
      assert.match(jobs[name].image, /@sha256:[0-9a-f]{64}$/, name);
    }
  });
  const previewJobs = { deploy: jobs["preview:deploy"], teardown: jobs["preview:teardown"] };
  it("has both jobs, not interruptible, one at a time per stage", () => {
    for (const [name, job] of Object.entries(previewJobs)) {
      assert.ok(job, name);
      assert.equal(job.interruptible, false, name);
      assert.equal(job.resource_group, "preview/pr-$CI_MERGE_REQUEST_IID", name);
    }
  });
  it("runs only for merge requests from this project with the account variable set", () => {
    for (const job of Object.values(previewJobs)) {
      const rule = job.rules[0].if;
      assert.ok(rule.includes('$CI_PIPELINE_SOURCE == "merge_request_event"'));
      assert.ok(rule.includes("$CI_MERGE_REQUEST_SOURCE_PROJECT_ID == $CI_PROJECT_ID"));
      assert.ok(rule.includes("$PREVIEW_CLOUDFLARE_ACCOUNT_ID"));
    }
  });
  it("deploy is an environment with a URL, an on_stop job and a backstop; teardown is manual and stops it", () => {
    assert.deepEqual(previewJobs.deploy.environment, {
      name: "preview/pr-$CI_MERGE_REQUEST_IID",
      url: "$PREVIEW_URL",
      on_stop: "preview:teardown",
      auto_stop_in: "14 days",
    });
    assert.equal(previewJobs.teardown.environment.action, "stop");
    assert.equal(previewJobs.teardown.rules[0].when, "manual");
    assert.deepEqual(previewJobs.deploy.artifacts.reports, { dotenv: "preview.env" });
  });
  it("runs the same script and keeps the token out of the verifier", () => {
    assert.ok(previewJobs.deploy.script.includes("pnpm exec vp run pr-preview -- deploy"));
    assert.ok(previewJobs.teardown.script.includes("pnpm exec vp run pr-preview -- teardown"));
    assert.ok(
      previewJobs.deploy.script.some(
        (line) =>
          line.startsWith("env -u PREVIEW_CLOUDFLARE_API_TOKEN") && line.includes("preview:verify"),
      ),
    );
    assert.equal(previewJobs.deploy.variables.CHROME_PATH, "/usr/bin/chromium");
  });
  it("never refers to a branch name, title, description or commit message", () => {
    const text = JSON.stringify(previewJobs);
    for (const name of FORBIDDEN_GITLAB) assert.equal(text.includes(name), false, name);
  });
  it("keeps verify and secrets free of Cloudflare variables", () => {
    assert.equal(JSON.stringify([jobs.verify, jobs.secrets]).includes("PREVIEW_CLOUDFLARE"), false);
  });
  it("a planted twin with a title, a missing resource_group or an interruptible job would be caught", () => {
    const problems = (twin) => {
      const found = [];
      for (const job of [twin["preview:deploy"], twin["preview:teardown"]]) {
        if (job.interruptible !== false) found.push("interruptible");
        if (!job.resource_group) found.push("resource_group");
      }
      const text = JSON.stringify([twin["preview:deploy"], twin["preview:teardown"]]);
      for (const name of FORBIDDEN_GITLAB) if (text.includes(name)) found.push(name);
      return found;
    };
    assert.deepEqual(problems(jobs), []);
    const bad = structuredClone(jobs);
    bad["preview:deploy"].interruptible = true;
    delete bad["preview:teardown"].resource_group;
    bad["preview:deploy"].script.push('echo "$CI_MERGE_REQUEST_TITLE"');
    assert.deepEqual(problems(bad), ["interruptible", "resource_group", "CI_MERGE_REQUEST_TITLE"]);
  });
});
