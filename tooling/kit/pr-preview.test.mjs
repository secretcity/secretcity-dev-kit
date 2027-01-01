// The Preview script end to end, with the world replaced: dry-run fixtures, refusals that start no
// process, and a real-mode run against fakes. docs/design/pr-previews.md, "Dry-run mode and `act`".
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vite-plus/test";
import { stackTestManifest } from "./stack-test-root.mjs";
import { EXIT, fixtureFetch, main } from "./pr-preview.mjs";

// The kit is "secretcity-dev-kit"; a copy made from it has its own id, and its Worker names follow.
const ID = /^id:\s*(\S+)/m.exec(
  readFileSync(new URL("../../service.yaml", import.meta.url), "utf8"),
)[1];
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const FAKE_TOKEN = "fake-token-value-for-tests-only-0123456789";
const FAKE_CLIENT_SECRET = "fake-client-secret-for-tests-only";
const AUD = "b".repeat(64);
const WORKER_URL = `https://${ID}-pr-12.example-subdomain.workers.dev`;
const OWNER = "github:123456789#12";
const FIXTURES = "tooling/kit/fixtures/pr-preview/";
const fixturePath = (name) => `${ROOT}${FIXTURES}${name}`;
const readFixture = (name) => JSON.parse(readFileSync(fixturePath(name), "utf8"));

const baseEnv = (event, extra = {}) => ({
  PATH: "/usr/bin",
  GITHUB_EVENT_NAME: "pull_request",
  GITHUB_EVENT_PATH: fixturePath(event),
  GITHUB_REPOSITORY_ID: "123456789",
  GITHUB_OUTPUT: "/outputs",
  PREVIEW_CLOUDFLARE_API_TOKEN: FAKE_TOKEN,
  PREVIEW_VERIFIER_CLIENT_SECRET: FAKE_CLIENT_SECRET,
  PREVIEW_CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  PREVIEW_ACCESS_AUD: AUD,
  PREVIEW_ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
  PREVIEW_VERIFIER_CLIENT_ID: "0123abcd.access",
  ...extra,
});
const dryEnv = (event, extra) => baseEnv(event, { ACT: "true", ...extra });
const realEnv = (event, extra) => baseEnv(event, { CI: "true", GITHUB_ACTIONS: "true", ...extra });

/** A world that records every call. `state` says what `alchemy state read` finds. */
function world({ state, runResult = () => ({ status: 0 }), fetchImpl } = {}) {
  const calls = { fetch: [], run: [], out: [], err: [], outputs: "" };
  const answer = fixtureFetch(readFixture("cloudflare-ok.json"), 8);
  const fixedState = state ?? { exists: false };
  const missing = { status: 1, stdout: "", stderr: "path does not exist" };
  const stateRead = (invocation) => {
    const path = invocation.args[invocation.args.indexOf("read") + 1];
    if (!fixedState.exists) return missing;
    if (path.endsWith("/output")) {
      return fixedState.outputs === undefined
        ? missing
        : { status: 0, stdout: JSON.stringify(fixedState.outputs), stderr: "" };
    }
    return {
      status: 0,
      stdout: JSON.stringify({ [`${ID}/pr-12/Web`]: { status: "created" } }),
      stderr: "",
    };
  };
  const deps = {
    fetch: async (url, init) => {
      calls.fetch.push({ url: String(url), method: init?.method ?? "GET" });
      return (fetchImpl ?? answer)(url, init);
    },
    run(invocation, options = {}) {
      calls.run.push({ ...invocation, capture: options.capture === true });
      if (invocation.args.includes("state") && invocation.args.includes("read")) {
        return stateRead(invocation);
      }
      return runResult(invocation);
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
    now: () => new Date("2026-12-04T00:00:00Z"),
    out: (line) => calls.out.push(line),
    err: (line) => calls.err.push(line),
    expectedStoreVersion: () => 8,
  };
  return { deps, calls };
}

const run = (command, env, w = world(), argv = []) =>
  main({ argv: [command, ...argv], env, root: ROOT, deps: w.deps }).then((code) => ({
    code,
    ...w.calls,
  }));

const printed = (result) => [...result.out, ...result.err].join("\n");
const ours = { exists: true, outputs: { previewOwner: OWNER, url: WORKER_URL } };

describe("deploys pr-<n> on opened, synchronize and reopened", () => {
  for (const name of ["github-opened.json", "github-synchronize.json", "github-reopened.json"]) {
    it(`${name}: the plan check for pr-12, then deploy --stage pr-12 --yes, in that order`, async () => {
      const result = await run("deploy", dryEnv(name));
      assert.equal(result.code, EXIT.done);
      const lines = result.out.filter((line) => line.startsWith("DRY RUN:"));
      assert.equal(lines.length, 2);
      assert.match(lines[0], /^DRY RUN: node tooling\/kit\/pr-preview-plan\.mjs pr-12 \(env: /);
      assert.match(
        lines[1],
        /^DRY RUN: vp exec alchemy deploy --stage pr-12 --yes \(env: CI, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, KIT_PREVIEW_OWNER/,
      );
      assert.equal(result.run.length, 0, "a dry run starts no process");
      assert.match(
        result.outputs,
        new RegExp(`^url=https:\\/\\/${ID}-pr-12\\.[a-z-]+\\.workers\\.dev$`, "m"),
      );
      assert.match(result.outputs, /^dry-run=true$/m);
      assert.match(result.outputs, /^stopped-at=$/m);
    });
  }

  it("a real run starts the plan check then deploy, with the preview account and the checked stage", async () => {
    const result = await run("deploy", realEnv("github-synchronize.json"), world({ state: ours }));
    assert.equal(result.code, EXIT.done, printed(result));
    const started = result.run.filter((call) => !call.args.includes("state"));
    assert.deepEqual(
      started.map((call) => [call.command, ...call.args]),
      [
        ["node", "tooling/kit/pr-preview-plan.mjs", "pr-12"],
        ["vp", "exec", "alchemy", "deploy", "--stage", "pr-12", "--yes"],
      ],
    );
    for (const call of started) {
      assert.equal(call.env.CLOUDFLARE_ACCOUNT_ID, ACCOUNT);
      assert.equal(call.env.CLOUDFLARE_API_TOKEN, FAKE_TOKEN);
      assert.equal(call.env.CI, "true");
      assert.equal(call.env.KIT_PREVIEW_OWNER, OWNER);
      assert.equal(call.env.PREVIEW_CLOUDFLARE_API_TOKEN, undefined);
      assert.equal(call.env.PREVIEW_VERIFIER_CLIENT_SECRET, undefined);
    }
    assert.match(result.outputs, new RegExp(`^url=https:\\/\\/${ID}-pr-12\\.`, "m"));
    assert.match(result.outputs, /^dry-run=false$/m);
  });
});

describe("teardown", () => {
  it("destroys pr-12 and no other stage when the pull request closes, merged or not", async () => {
    for (const name of ["github-closed-merged.json", "github-closed-unmerged.json"]) {
      const result = await run("teardown", dryEnv(name));
      assert.equal(result.code, EXIT.done);
      const lines = result.out.filter((line) => line.startsWith("DRY RUN:"));
      assert.equal(lines.length, 2);
      assert.match(lines[0], /^DRY RUN: node tooling\/kit\/pr-preview-plan\.mjs pr-12 --teardown /);
      assert.match(lines[1], /^DRY RUN: vp exec alchemy destroy --stage pr-12 --yes /);
      assert.match(result.outputs, /^removed=yes$/m);
    }
  });

  it("removes nothing, and succeeds, when the stage has no state", async () => {
    const env = dryEnv("github-closed-merged.json", {
      KIT_PREVIEW_FIXTURE: fixturePath("cloudflare-no-stage.json"),
    });
    const result = await run("teardown", env);
    assert.equal(result.code, EXIT.done);
    assert.equal(
      result.out.some(
        (line) => line.includes("alchemy destroy") || line.includes("pr-preview-plan.mjs"),
      ),
      false,
    );
    assert.match(result.outputs, /^removed=nothing$/m);
  });

  it("checks the removal plan before destroy, including a stage without outputs", async () => {
    for (const [status, stop] of [
      [1, "PLAN_FAILED"],
      [3, "PLAN_TOUCHES_OTHER_NAMES"],
      [4, "STATE_STORE_NOT_PREVIEW_DEFAULT"],
    ]) {
      for (const state of [ours, { exists: true }]) {
        const result = await run(
          "teardown",
          realEnv("github-closed-unmerged.json"),
          world({
            state,
            runResult: (call) => ({ status: call.command === "node" ? status : 0 }),
          }),
        );
        assert.equal(
          result.run.some((call) => call.args.includes("destroy")),
          false,
        );
        assert.equal(result.code, status === 1 ? EXIT.failed : EXIT.refused);
        assert.match(result.outputs, new RegExp("^stopped-at=" + stop + "$", "m"));
        assert.match(result.outputs, /^removed=no$/m);
        const plans = result.run.filter((call) => call.command === "node");
        assert.deepEqual(
          plans.map((p) => p.args),
          [["tooling/kit/pr-preview-plan.mjs", "pr-12", "--teardown"]],
        );
        assert.equal(plans[0].env.KIT_PREVIEW_OWNER, OWNER);
        assert.equal(plans[0].env.PREVIEW_VERIFIER_CLIENT_SECRET, undefined);
      }
    }
  });

  it("a real run destroys, reads the state again, and fails if anything is left", async () => {
    const left = await run(
      "teardown",
      realEnv("github-closed-merged.json"),
      world({ state: ours }),
    );
    assert.equal(left.code, EXIT.failed);
    assert.match(left.outputs, /^stopped-at=NOT_EMPTY_AFTER_DESTROY$/m);
    assert.match(left.outputs, /^removed=no$/m);
  });

  it("a stage whose output read is the literal null, or empty, is half deployed and so ours", async () => {
    for (const outputs of [null]) {
      const w = world({ state: { exists: true, outputs } });
      const result = await run("teardown", realEnv("github-closed-merged.json"), w);
      assert.equal(
        result.run.some((call) => call.args.includes("destroy")),
        true,
        JSON.stringify(outputs),
      );
    }
    const w = world({ state: ours });
    const original = w.deps.run;
    w.deps.run = (invocation, options) =>
      invocation.args.includes("state") && invocation.args.at(-1).endsWith("/output")
        ? { status: 0, stdout: "  \n", stderr: "" }
        : original(invocation, options);
    const empty = await run("teardown", realEnv("github-closed-merged.json"), w);
    assert.equal(
      empty.run.some((call) => call.args.includes("destroy")),
      true,
    );
  });

  it("an output read that is not exactly one JSON object is unreadable: nothing is destroyed", async () => {
    const owned = JSON.stringify({ previewOwner: OWNER, url: WORKER_URL });
    for (const stdout of [
      `{}\n${owned}`,
      `${owned}\n{}`,
      `log line\n${owned}`,
      `${owned} ${owned}`,
      "[]",
      "0",
      "true",
      '"null"',
      "nul",
      `${owned.slice(0, 20)}`,
    ]) {
      const w = world({ state: ours });
      const original = w.deps.run;
      w.deps.run = (invocation, options) =>
        invocation.args.includes("state") && invocation.args.at(-1).endsWith("/output")
          ? { status: 0, stdout, stderr: "" }
          : original(invocation, options);
      const result = await run("teardown", realEnv("github-closed-merged.json"), w);
      assert.equal(result.code, EXIT.refused, JSON.stringify(stdout));
      assert.match(result.outputs, /^stopped-at=STATE_UNREADABLE$/m, JSON.stringify(stdout));
      assert.equal(
        result.run.some((call) => call.args.includes("destroy")),
        false,
        JSON.stringify(stdout),
      );
    }
  });

  it("a real run that finds the stage gone afterwards says removed", async () => {
    let destroyed = false;
    const w = world({ state: ours });
    const original = w.deps.run;
    w.deps.run = (invocation, options) => {
      if (invocation.args.includes("destroy")) {
        destroyed = true;
        w.calls.run.push({ ...invocation, capture: false });
        return { status: 0 };
      }
      if (destroyed && invocation.args.includes("state")) {
        w.calls.run.push({ ...invocation, capture: true });
        return { status: 1, stdout: "", stderr: "path does not exist" };
      }
      return original(invocation, options);
    };
    const result = await run("teardown", realEnv("github-closed-merged.json"), w);
    assert.equal(result.code, EXIT.done, printed(result));
    assert.match(result.outputs, /^removed=yes$/m);
    assert.deepEqual(
      result.run.filter((call) => call.args.includes("destroy")).map((call) => call.args),
      [["exec", "alchemy", "destroy", "--stage", "pr-12", "--yes"]],
    );
  });

  it("a destroy that fails is a failed step, not a refusal", async () => {
    const w = world({
      state: ours,
      runResult: (call) => ({ status: call.args.includes("destroy") ? 1 : 0 }),
    });
    const result = await run("teardown", realEnv("github-closed-merged.json"), w);
    assert.equal(result.code, EXIT.failed);
    assert.match(result.outputs, /^stopped-at=DESTROY_FAILED$/m);
  });
});

describe("refusals start no Alchemy process", () => {
  const open = "github-opened.json";
  const close = "github-closed-merged.json";
  const cases = [
    ["a fork", "deploy", () => dryEnv("github-fork.json"), "FORK"],
    ["a fork's teardown", "teardown", () => dryEnv("github-fork.json"), "FORK"],
    [
      "pull_request_target",
      "deploy",
      () => realEnv(open, { GITHUB_EVENT_NAME: "pull_request_target" }),
      "WRONG_TRIGGER",
    ],
    [
      "workflow_dispatch",
      "deploy",
      () => realEnv(open, { GITHUB_EVENT_NAME: "workflow_dispatch" }),
      "WRONG_TRIGGER",
    ],
    ["deploy on a close", "deploy", () => realEnv(close), "WRONG_ACTION"],
    ["teardown on an open", "teardown", () => realEnv(open), "WRONG_ACTION"],
    ["not in CI", "deploy", () => baseEnv(open), "NOT_IN_CI"],
    [
      "an empty account variable",
      "deploy",
      () => realEnv(open, { PREVIEW_CLOUDFLARE_ACCOUNT_ID: "" }),
      "ACCOUNT_VARIABLE_EMPTY",
    ],
    [
      "an uppercase account id",
      "deploy",
      () => realEnv(open, { PREVIEW_CLOUDFLARE_ACCOUNT_ID: ACCOUNT.toUpperCase() }),
      "ACCOUNT_VARIABLE_INVALID",
    ],
    [
      "the production account",
      "deploy",
      () => realEnv(open, { PRODUCTION_CLOUDFLARE_ACCOUNT_ID: ACCOUNT }),
      "ACCOUNT_IS_PRODUCTION",
    ],
    [
      "a steering variable",
      "deploy",
      () => realEnv(open, { CLOUDFLARE_ACCOUNT_ID: "f".repeat(32) }),
      "ACCOUNT_STEERED",
    ],
    [
      "a missing token",
      "deploy",
      () => realEnv(open, { PREVIEW_CLOUDFLARE_API_TOKEN: "" }),
      "TOKEN_MISSING",
    ],
    [
      "a bad audience",
      "deploy",
      () => realEnv(open, { PREVIEW_ACCESS_AUD: "nope" }),
      "ACCESS_VALUE_INVALID",
    ],
  ];
  for (const [label, command, env, code] of cases) {
    it(`${label}: ${code}, exit 3, no process, no write`, async () => {
      const result = await run(command, env());
      assert.equal(result.code, EXIT.refused, printed(result));
      assert.match(result.err.join("\n"), new RegExp(`^REFUSED ${code}: `, "m"));
      assert.equal(result.run.length, 0, "no process");
      assert.equal(
        result.fetch.every((call) => call.method === "GET"),
        true,
        "no Cloudflare write",
      );
      assert.match(result.outputs, new RegExp(`^stopped-at=${code}$`, "m"));
    });
  }

  it("a token that reaches another account is refused before any process", async () => {
    const fixture = readFixture("cloudflare-ok.json");
    fixture.routes
      .find((route) => route.match === "/accounts?per_page=50")
      .body.result.push({ id: "f".repeat(32) });
    const result = await run(
      "deploy",
      realEnv(open),
      world({ fetchImpl: fixtureFetch(fixture, 8) }),
    );
    assert.equal(result.code, EXIT.refused);
    assert.match(result.outputs, /^stopped-at=TOKEN_ACCOUNT_MISMATCH$/m);
    assert.equal(result.run.length, 0);
  });

  it("a token Cloudflare says is expired is refused before any process", async () => {
    const fixture = readFixture("cloudflare-ok.json");
    fixture.routes.find((route) => route.match === "/tokens/verify").body.result.status = "expired";
    const result = await run(
      "deploy",
      realEnv(open),
      world({ fetchImpl: fixtureFetch(fixture, 8) }),
    );
    assert.equal(result.code, EXIT.refused);
    assert.match(result.outputs, /^stopped-at=TOKEN_NOT_ACTIVE$/m);
    assert.equal(result.run.length, 0);
  });

  it("Cloudflare that cannot be reached is CLOUDFLARE_UNREADABLE", async () => {
    const offline = async () => {
      throw new Error("offline");
    };
    const result = await run("deploy", realEnv(open), world({ fetchImpl: offline }));
    assert.equal(result.code, EXIT.refused);
    assert.match(result.outputs, /^stopped-at=CLOUDFLARE_UNREADABLE$/m);
    assert.equal(result.run.length, 0);
  });

  it("a store that is not current is refused before any process", async () => {
    const fixture = readFixture("cloudflare-ok.json");
    const route = fixture.routes.find((candidate) =>
      candidate.match.includes("alchemy-state-store"),
    );
    route.status = 404;
    route.body = { success: false, errors: [{ code: 10007 }] };
    const result = await run(
      "deploy",
      realEnv(open),
      world({ fetchImpl: fixtureFetch(fixture, 8) }),
    );
    assert.equal(result.code, EXIT.refused);
    assert.match(result.outputs, /^stopped-at=STATE_STORE_NOT_CURRENT$/m);
    assert.equal(result.run.length, 0);
  });

  it("a stage owned by another repository is refused before deploy or destroy", async () => {
    const foreign = { exists: true, outputs: { previewOwner: "github:999#12" } };
    for (const [command, event] of [
      ["deploy", open],
      ["teardown", close],
    ]) {
      const result = await run(command, realEnv(event), world({ state: foreign }));
      assert.equal(result.code, EXIT.refused);
      assert.match(result.outputs, /^stopped-at=STAGE_OWNED_ELSEWHERE$/m);
      assert.equal(result.run.filter((call) => !call.args.includes("state")).length, 0);
    }
  });

  it("a state read that fails is STATE_UNREADABLE, and nothing is deployed or destroyed", async () => {
    const w = world();
    w.deps.run = (invocation) => {
      w.calls.run.push(invocation);
      return { status: 1, stdout: "", stderr: "connection refused" };
    };
    for (const [command, event] of [
      ["deploy", open],
      ["teardown", close],
    ]) {
      const result = await run(command, realEnv(event), w);
      assert.equal(result.code, EXIT.refused);
      assert.match(result.outputs, /^stopped-at=STATE_UNREADABLE$/m);
    }
    assert.equal(
      w.calls.run.every((call) => call.args.includes("state")),
      true,
    );
  });

  it("a plan check that finds another state store stops the deploy with its own code", async () => {
    const w = world({ runResult: (call) => ({ status: call.command === "node" ? 4 : 0 }) });
    const result = await run("deploy", realEnv(open), w);
    assert.equal(result.code, EXIT.refused);
    assert.match(result.outputs, /^stopped-at=STATE_STORE_NOT_PREVIEW_DEFAULT$/m);
    assert.equal(
      w.calls.run.some((call) => call.args.includes("deploy")),
      false,
    );
  });

  it("a plan check that refuses stops the deploy", async () => {
    const w = world({ runResult: (call) => ({ status: call.command === "node" ? 3 : 0 }) });
    const result = await run("deploy", realEnv(open), w);
    assert.equal(result.code, EXIT.refused);
    assert.match(result.outputs, /^stopped-at=PLAN_TOUCHES_OTHER_NAMES$/m);
    assert.equal(
      w.calls.run.some((call) => call.args.includes("deploy")),
      false,
    );
  });

  it("a deploy that fails after every guard passed exits 1", async () => {
    const w = world({ runResult: (call) => ({ status: call.args.includes("deploy") ? 1 : 0 }) });
    const result = await run("deploy", realEnv(open), w);
    assert.equal(result.code, EXIT.failed);
    assert.match(result.outputs, /^stopped-at=DEPLOY_FAILED$/m);
  });

  it("a url output for another host is refused and its value is not written", async () => {
    const evil = {
      previewOwner: OWNER,
      url: `https://${ID}-pr-12.example.workers.dev.evil.test`,
    };
    const result = await run(
      "deploy",
      realEnv(open),
      world({ state: { exists: true, outputs: evil } }),
    );
    assert.equal(result.code, EXIT.refused);
    assert.match(result.outputs, /^stopped-at=PREVIEW_URL_INVALID$/m);
    assert.equal(result.outputs.includes("evil.test"), false);
    assert.equal(result.outputs.includes("url="), false);
  });

  it("usage: only deploy or teardown, and no stage, number or account on the command line", async () => {
    for (const argv of [
      [],
      ["destroy"],
      ["deploy", "pr-12"],
      ["deploy", "teardown"],
      ["--stage", "pr-1"],
    ]) {
      const w = world();
      const code = await main({ argv, env: realEnv(open), root: ROOT, deps: w.deps });
      assert.equal(code, EXIT.usage);
      assert.equal(w.calls.run.length, 0);
    }
  });
});

describe("fork fixtures", () => {
  it("deploy and teardown are refused for the fork fixture, in dry-run too", async () => {
    for (const command of ["deploy", "teardown"]) {
      const result = await run(command, dryEnv("github-fork.json"));
      assert.equal(result.code, EXIT.refused);
      assert.match(result.outputs, /^stopped-at=FORK$/m);
    }
  });
});

describe("dry run", () => {
  it("is on for --dry-run, KIT_PREVIEW_DRY_RUN=1 and ACT=true, and never calls the real fetch", async () => {
    const cases = [
      [baseEnv("github-opened.json"), ["--dry-run"]],
      [baseEnv("github-opened.json", { KIT_PREVIEW_DRY_RUN: "1" }), []],
      [baseEnv("github-opened.json", { ACT: "true" }), []],
    ];
    for (const [env, argv] of cases) {
      const result = await run("deploy", env, world(), argv);
      assert.equal(result.code, EXIT.done, printed(result));
      assert.equal(result.fetch.length, 0);
      assert.equal(result.run.length, 0);
    }
  });
  it("is not turned on by KIT_PREVIEW_DRY_RUN=0 or an ACT that is not true", async () => {
    for (const extra of [{ KIT_PREVIEW_DRY_RUN: "0" }, { ACT: "false" }, { ACT: "1" }]) {
      const result = await run("deploy", baseEnv("github-opened.json", extra));
      assert.equal(result.code, EXIT.refused);
      assert.match(result.outputs, /^stopped-at=NOT_IN_CI$/m);
    }
  });
  it("the fixture's fetch refuses a write", async () => {
    const fetchFixture = fixtureFetch({ routes: [] }, 8);
    await assert.rejects(() =>
      fetchFixture("https://api.cloudflare.com/client/v4/accounts", { method: "POST" }),
    );
  });
});

describe("never prints the token", () => {
  it("stdout, stderr, outputs and every argv are free of the token and the client secret", async () => {
    const results = [
      await run("deploy", dryEnv("github-opened.json")),
      await run("teardown", dryEnv("github-closed-merged.json")),
      await run("deploy", dryEnv("github-fork.json")),
      await run("deploy", realEnv("github-opened.json"), world({ state: ours })),
      await run("deploy", realEnv("github-opened.json", { PREVIEW_ACCESS_AUD: FAKE_TOKEN })),
    ];
    for (const result of results) {
      const everything = JSON.stringify([
        result.out,
        result.err,
        result.outputs,
        result.run.map((call) => [call.command, call.args]),
      ]);
      assert.equal(everything.includes(FAKE_TOKEN), false);
      assert.equal(everything.includes(FAKE_CLIENT_SECRET), false);
    }
  });
  it("reads Cloudflare with GET only, and never puts the token in a URL", async () => {
    const result = await run("deploy", realEnv("github-opened.json"), world({ state: ours }));
    assert.equal(result.code, EXIT.done, printed(result));
    assert.ok(result.fetch.length >= 3);
    for (const call of result.fetch) {
      assert.equal(call.method, "GET");
      assert.equal(call.url.includes(FAKE_TOKEN), false);
      assert.equal(call.url.startsWith("https://api.cloudflare.com/client/v4/"), true);
    }
  });
});

describe("outputs", () => {
  it("writes only values in their pattern, so no value carries a newline into a second output", async () => {
    const evil = { previewOwner: OWNER, url: `${WORKER_URL}\nstopped-at=` };
    const result = await run(
      "deploy",
      realEnv("github-opened.json"),
      world({ state: { exists: true, outputs: evil } }),
    );
    assert.equal(result.code, EXIT.refused);
    assert.equal((result.outputs.match(/^stopped-at=/gm) ?? []).length, 1);
  });
  it("gitlab writes PREVIEW_URL to the dotenv file and nothing else", async () => {
    const env = {
      PATH: "/usr/bin",
      CI: "true",
      GITLAB_CI: "true",
      CI_PIPELINE_SOURCE: "merge_request_event",
      CI_MERGE_REQUEST_IID: "12",
      CI_PROJECT_ID: "55",
      CI_MERGE_REQUEST_SOURCE_PROJECT_ID: "55",
      CI_COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567",
      KIT_PREVIEW_DOTENV: "/preview.env",
      PREVIEW_CLOUDFLARE_API_TOKEN: FAKE_TOKEN,
      PREVIEW_CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
    };
    const owned = { exists: true, outputs: { previewOwner: "gitlab:55!12", url: WORKER_URL } };
    const result = await run("deploy", env, world({ state: owned }));
    assert.equal(result.code, EXIT.done, printed(result));
    assert.equal(result.outputs, `PREVIEW_URL=${WORKER_URL}\n`);
  });
});

describe("the state store a Preview uses", () => {
  it("is the preview account's default even when service.yaml names a production store", async () => {
    const root = mkdtempSync(join(tmpdir(), "pr-preview-root-"));
    const yaml = stackTestManifest(ROOT, {
      stateStore: { workerName: "production-only-store", domain: "state.example.com" },
    });
    assert.match(yaml, /workerName: production-only-store/);
    writeFileSync(join(root, "service.yaml"), yaml);
    const w = world({ state: ours });
    const result = await main({
      argv: ["deploy"],
      env: realEnv("github-opened.json"),
      root,
      deps: w.deps,
    }).then((code) => ({ code, ...w.calls }));
    assert.equal(result.code, EXIT.done, printed(result));
    const urls = result.fetch.map((call) => call.url).join("\n");
    assert.match(urls, /workers\/scripts\/alchemy-state-store\/settings/);
    assert.equal(urls.includes("production-only-store"), false);
    assert.equal(urls.includes("state.example.com"), false);
  });
});
