// Review probes for pull request #15, round 2 (confirmation of 66a0ffb), written to the blocks the
// orchestrator listed because the reviewer's own file could not be written. Every block asserts a
// property of the Preview guards; all of them pass at the head that carries this file.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "vite-plus/test";
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";
import { resourceNameFor } from "../../packages/app-worker/src/stack-stage.mjs";
import { runPlan } from "./infra-plan.mjs";
import { makeApplyContext, NOOP, stackPlan } from "./infra-test-kit.mjs";
import { planDocument } from "./plan-code.mjs";
import { stateFromJobs } from "./pr-preview-comment.mjs";
import { EXIT, fixtureFetch, main } from "./pr-preview.mjs";
import { chosenStoreProblem, planNamesProblem } from "./preview-stage.mjs";
import { Bucket } from "@alchemy.run/cloudflare/R2";
import { db, plan as harnessPlan } from "./upgrade-plan-harness.mjs";

// The kit is "secretcity-dev-kit"; a copy made from it has its own id, and its Worker names follow.
const ID = /^id:\s*(\S+)/m.exec(
  readFileSync(new URL("../../service.yaml", import.meta.url), "utf8"),
)[1];
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
// An app owns infra/app.ts and may declare its own resources there, so the checks that compare the
// kinds of resources declared with the kit's empty default run only in the kit (copier.yml is not
// copied into an app). The Preview Worker's no-domain, no-routes, no-clone checks run everywhere.
const inKit = existsSync(`${ROOT}copier.yml`);
const read = (path) => readFileSync(`${ROOT}${path}`, "utf8");
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const FAKE_TOKEN = "fake-token-value-for-review-15b-probes-0123456789";
const OWNER = "github:123456789#12";
const URL_OK = `https://${ID}-pr-12.example-subdomain.workers.dev`;
const fixturePath = (name) => `${ROOT}tooling/kit/fixtures/pr-preview/${name}`;

describe("(1) the kit's own Preview stack plans only types a Preview allows, all named for the stage", () => {
  it("the stack's Preview Worker and D1 database set none of clone, domain, routes", () => {
    const evaluation = evaluateStack(`${ROOT}alchemy.run.ts`);
    assert.equal(evaluation.ok, true, evaluation.error);
    const preview = evaluation.preview;
    if (inKit) {
      assert.deepEqual(
        preview.declared.map((resource) => resource.kind),
        ["Database"],
      );
    }
    assert.equal(preview.name, `${ID}-pr-1`);
    for (const key of ["domain", "domains", "routes", "clone"]) {
      assert.equal(key in preview, false, key);
    }
    assert.equal(
      /production\s*&&\s*appDomain\s*!==\s*""\s*\?\s*\{\s*domain:\s*appDomain\s*\}/.test(
        read("alchemy.run.ts"),
      ),
      true,
      "the Worker's domain is set in production only",
    );
  });

  it("real engine rows: the D1 and R2 types are the allowlisted strings, named rows pass, a nameless bucket says how to name it", async () => {
    const users = await harnessPlan(db("Users", "app-users-pr-12"), {}, "pr-12");
    const rows = (raw) => planDocument({ native: raw }).resources;
    const usersRows = rows(users.raw);
    assert.deepEqual(
      usersRows.map((row) => row.type),
      ["Cloudflare.D1Database"],
    );
    assert.equal(planNamesProblem(usersRows, "pr-12"), "");

    const named = await harnessPlan(Bucket("Uploads", { name: "app-uploads-pr-12" }), {}, "pr-12");
    const namedRows = rows(named.raw);
    assert.deepEqual(
      namedRows.map((row) => row.type),
      ["Cloudflare.R2.Bucket"],
    );
    assert.equal(planNamesProblem(namedRows, "pr-12"), "");

    const nameless = await harnessPlan(Bucket("Uploads", {}), {}, "pr-12");
    assert.match(planNamesProblem(rows(nameless.raw), "pr-12"), /context\.name\("<base>"\)/);

    const kv = [
      {
        fqn: "Cache",
        type: "Cloudflare.KV.Namespace",
        action: "create",
        props: { title: "app-cache-pr-12" },
      },
    ];
    assert.equal(planNamesProblem(kv, "pr-12"), "");
  });
});

describe("(2) resource names, and the copies of infra/app.ts", () => {
  it("resourceNameFor keeps the whole stage, and refuses a name it would have to cut", () => {
    assert.equal(resourceNameFor("production", "app", "prod", "users"), "app-users");
    assert.equal(resourceNameFor("preview", "app", "pr-12", "users"), "app-users-pr-12");
    assert.equal(resourceNameFor("local", "app", "local", "users"), "app-users-local");
    assert.throws(() => resourceNameFor("preview", "a".repeat(55), "pr-12", "users"), /63/);
  });
  it.skipIf(!inKit)("the template and fixture copies equal the root files", () => {
    for (const [root, copy] of [
      ["infra/app.ts", "packages/create-app/template/app/infra/app.ts"],
      ["infra/app.ts", "tooling/kit/fixtures/infra-app.ts.txt"],
      ["alchemy.run.ts", "packages/create-app/template/app/alchemy.run.ts"],
      ["infra/context.ts", "packages/create-app/template/app/infra/context.ts"],
    ]) {
      assert.equal(read(copy), read(root), copy);
    }
  });
});

describe("(3) the chosen store: padded, cased and list values are refused", () => {
  for (const chosen of [
    { backend: " cloudflare" },
    { backend: "Cloudflare" },
    { backend: "cloudflare", workerName: " alchemy-state-store" },
    { backend: "cloudflare", workerName: "Alchemy-State-Store" },
    { backend: "cloudflare", workerName: "alchemy-state-store ", domain: "" },
    { backend: "cloudflare", domain: " " },
    [],
    ["cloudflare"],
  ]) {
    it(`refuses ${JSON.stringify(chosen)}`, () => assert.notEqual(chosenStoreProblem(chosen), ""));
  }
  it("accepts the default, written out or left out", () => {
    for (const chosen of [
      { backend: "cloudflare" },
      { backend: "cloudflare", workerName: "alchemy-state-store" },
      { backend: "cloudflare", workerName: "", domain: "" },
    ]) {
      assert.equal(chosenStoreProblem(chosen), "");
    }
  });
});

describe("(4) the comment's edge cases", () => {
  it("an evil URL with a failed verify is Deploy failed, not Verify failed", () => {
    for (const url of ["https://evil.example.test", "http://x.workers.dev", "", undefined]) {
      const verdict = stateFromJobs({
        deploy: { result: "failure", verify: "failed", url, stoppedAt: "", tokenExpires: "" },
        teardown: { result: "skipped" },
      });
      assert.equal(verdict.state, "deploy-failed", String(url));
    }
  });
  it("a stop code beats a failed verify", () => {
    const refused = stateFromJobs({
      deploy: { result: "failure", verify: "failed", url: URL_OK, stoppedAt: "FORK" },
      teardown: { result: "skipped" },
    });
    assert.equal(refused.state, "refused");
    const failed = stateFromJobs({
      deploy: { result: "failure", verify: "failed", url: URL_OK, stoppedAt: "DEPLOY_FAILED" },
      teardown: { result: "skipped" },
    });
    assert.equal(failed.state, "deploy-failed");
  });
});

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
  const calls = { run: [], outputs: "" };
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
          stdout: JSON.stringify({ [`${ID}/pr-12/Web`]: {} }),
          stderr: "",
        };
      }
      if (invocation.args.includes("destroy")) calls.destroyed = true;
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
    out: () => {},
    err: () => {},
    expectedStoreVersion: () => 8,
  };
  return { deps, calls };
}

describe("(5) the output read: only empty, null or one JSON object", () => {
  const owned = JSON.stringify({ previewOwner: OWNER, url: URL_OK });
  for (const stdout of [
    '"null"',
    "0",
    "[]",
    "true",
    "WARN: update available\nnull",
    "nul",
    "{}\n" + owned,
  ]) {
    it(`teardown refuses ${JSON.stringify(stdout.slice(0, 30))} with no destroy`, async () => {
      const w = world({ status: 0, stdout, stderr: "" });
      const code = await main({
        argv: ["teardown"],
        env: realEnv("github-closed-unmerged.json"),
        root: ROOT,
        deps: w.deps,
      });
      assert.equal(code, EXIT.refused);
      assert.match(w.calls.outputs, /^stopped-at=STATE_UNREADABLE$/m);
      assert.equal(
        w.calls.run.some((call) => call.args.includes("destroy")),
        false,
      );
    });
  }
  it("a padded null is no outputs, so a half-deployed stage is ours and is destroyed", async () => {
    const w = world({ status: 0, stdout: "\n  null \n", stderr: "" });
    await main({
      argv: ["teardown"],
      env: realEnv("github-closed-unmerged.json"),
      root: ROOT,
      deps: w.deps,
    });
    assert.equal(
      w.calls.run.some((call) => call.args.includes("destroy")),
      true,
    );
  });
});

describe("(6) the read-only commands refuse KIT_PREVIEW_OWNER", () => {
  it("runPlan stops before it reads or plans anything", async () => {
    const ctx = makeApplyContext({
      plans: [stackPlan([NOOP])],
      ctx: { env: { PATH: "/usr/bin", KIT_PREVIEW_OWNER: OWNER } },
    });
    await assert.rejects(runPlan([], ctx), /KIT_PREVIEW_OWNER/);
    assert.deepEqual(ctx.log, []);
  });
});
