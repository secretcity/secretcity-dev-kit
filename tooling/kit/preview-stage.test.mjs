import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "vite-plus/test";
import {
  MAX_PULL_REQUEST_NUMBER,
  PREVIEW_STATE_STORE,
  PreviewGuardError,
  REFUSALS,
  assertInCi,
  buildChildEnv,
  checkPreviewInputs,
  guardDeploy,
  guardTeardown,
  isPreviewStage,
  ownerMarker,
  PREVIEW_NAME_PROPS,
  PREVIEW_PLAN_TYPES,
  planNamesProblem,
  previewStageName,
  previewWorkerName,
  readPullRequestContext,
  validatePreviewUrl,
} from "./preview-stage.mjs";

describe("isPreviewStage", () => {
  for (const stage of ["pr-1", "pr-12", "pr-999999999", "pr-100"]) {
    it(`accepts ${stage}`, () => assert.equal(isPreviewStage(stage), true));
  }
  const refused = [
    "pr-1 ",
    " pr-1",
    "pr-1\t",
    "pr-1\n",
    "pr-1\r\n",
    "pr-1\u0000",
    "pr-01",
    "pr-0",
    "PR-1",
    "Pr-1",
    "pr-1-prod",
    "pr-1/x",
    "pr-*",
    "prod",
    "production",
    "preview",
    "local",
    "pr",
    "pr-",
    "pr-1000000000",
    "",
    undefined,
    null,
    1,
    ["pr-1"],
    { toString: () => "pr-1" },
    new String("pr-1"),
    "pr-١",
    "pr-１",
    "pr－1",
    "рr-1",
  ];
  for (const stage of refused) {
    it(`refuses ${JSON.stringify(stage) ?? String(stage)}`, () =>
      assert.equal(isPreviewStage(stage), false));
  }
});

describe("previewStageName", () => {
  it("names the stage after the number", () => assert.equal(previewStageName(12), "pr-12"));
  it("refuses numbers that are not pull request numbers", () => {
    for (const bad of [0, -1, 1.5, MAX_PULL_REQUEST_NUMBER + 1, "12", Number.NaN]) {
      assert.throws(() => previewStageName(bad));
    }
  });
});

describe("previewWorkerName", () => {
  it("joins the stack id and the stage", () =>
    assert.equal(previewWorkerName("my-app", "pr-12"), "my-app-pr-12"));
  it("refuses a name that is not a DNS label", () =>
    assert.throws(() => previewWorkerName("a".repeat(60), "pr-12")));
});

// ---------------------------------------------------------------------------------------------
// The guards (docs/design/pr-previews.md, "Must refuse"). One row per case.

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/pr-preview/${name}`, import.meta.url), "utf8"));
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const PRODUCTION = "fedcba9876543210fedcba9876543210";
const AUD = "a".repeat(64);
const TOKEN = "fake-token-value-for-tests-only-0123456789";
const NOW = new Date("2026-12-04T00:00:00Z");

const githubContext = (event = fixture("github-opened.json"), env = {}) =>
  readPullRequestContext("github", {
    env: { GITHUB_EVENT_NAME: "pull_request", GITHUB_REPOSITORY_ID: "123456789", ...env },
    event,
  });

const codeOf = (fn) => {
  try {
    fn();
  } catch (error) {
    assert.ok(error instanceof PreviewGuardError, `a guard error, got ${error}`);
    assert.ok(error.code in REFUSALS, `${error.code} is in the table`);
    assert.ok(error.message.length > 10);
    return error.code;
  }
  return "";
};

/** A complete, passing input; each test changes one thing. */
function goodInput(change = {}) {
  const context = change.context ?? githubContext();
  return {
    stage: context.stage,
    stackId: "my-app",
    context,
    variables: {
      previewAccountId: ACCOUNT,
      productionAccountId: PRODUCTION,
      accessTeamDomain: "team.cloudflareaccess.com",
      accessAud: AUD,
      verifierClientId: "0123abcd.access",
    },
    token: TOKEN,
    tokenCheck: {
      verify: {
        httpStatus: 200,
        success: true,
        status: "active",
        expiresOn: "2027-01-01T00:00:00Z",
      },
      accounts: { httpStatus: 200, success: true, ids: [ACCOUNT] },
    },
    store: "current",
    stateBackend: "cloudflare",
    stateStore: PREVIEW_STATE_STORE,
    stageState: { exists: false },
    ambientEnv: { PATH: "/usr/bin" },
    now: NOW,
    ...change,
  };
}
const deployInput = (change) => goodInput(change);
const closeContext = () => githubContext(fixture("github-closed-merged.json"));
const teardownInput = (change = {}) => goodInput({ context: closeContext(), ...change });

describe("the stage name guard", () => {
  const stages = [
    "pr-1 ",
    " pr-1",
    "pr-1\t",
    "pr-1\n",
    "pr-1\r\n",
    "pr-1\r",
    "pr-1\u0000",
    "pr-\u00001",
    "pr-01",
    "pr-001",
    "pr-0",
    "PR-1",
    "Pr-1",
    "pR-1",
    "pr-1-prod",
    "pr-1_prod",
    "pr-1/x",
    "pr-1/../prod",
    "pr-1*",
    "pr-*",
    "pr-?",
    "prod",
    "production",
    "preview",
    "live_runner",
    "dev_runner",
    "pr",
    "pr-",
    "",
    undefined,
    null,
    1,
    ["pr-1"],
    { toString: () => "pr-1" },
    new String("pr-1"),
    "pr-\u0661",
    "pr-\uff11",
    "pr-\u{1d7cf}",
    "pr-\u00b9",
    "pr\uff0d1",
    "pr\u20101",
    "pr\u20111",
    "pr\u20131",
    "pr\u22121",
    "\u0440r-1",
    "p\u0433-1",
    "pr-\u200b1",
    "\ufeffpr-1",
    "pr-1\u200d",
    "pr-\u00ad1",
    "\u202epr-1",
    "pr--1",
    "pr-+1",
    "pr-1e3",
    "pr-0x1",
    "pr-1.0",
    "pr_1",
    "pr 1",
    "pr-1000000000",
    "pr-9007199254740993",
    "pr-" + "9".repeat(100000),
  ];
  for (const raw of stages) {
    const stage = raw;
    const label =
      typeof stage === "string" ? JSON.stringify(stage.slice(0, 30)) : String(typeof stage);
    it(`guardDeploy and guardTeardown refuse ${label} as STAGE_NOT_PREVIEW`, () => {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ stage }))),
        "STAGE_NOT_PREVIEW",
      );
      assert.equal(
        codeOf(() => guardTeardown(teardownInput({ stage }))),
        "STAGE_NOT_PREVIEW",
      );
    });
  }

  it("refuses a valid name that is not this pull request's own (STAGE_NUMBER_MISMATCH)", () => {
    assert.equal(
      codeOf(() => guardDeploy(deployInput({ stage: "pr-7" }))),
      "STAGE_NUMBER_MISMATCH",
    );
    assert.equal(
      codeOf(() => guardTeardown(teardownInput({ stage: "pr-7" }))),
      "STAGE_NUMBER_MISMATCH",
    );
  });

  it("accepts only names that also match the contract's ^pr-\\d+$ (property test over random strings)", () => {
    const alphabet = ["p", "r", "-", "0", "1", "9", "\n", " ", "x", "\u0661", "_"];
    let seed = 12345;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648);
    for (let round = 0; round < 20000; round += 1) {
      const length = next() % 9;
      let text = round % 3 === 0 ? "pr-" : "";
      for (let index = 0; index < length; index += 1) text += alphabet[next() % alphabet.length];
      if (isPreviewStage(text)) {
        assert.match(text, /^pr-\d+$/);
        assert.equal(text, `pr-${Number(text.slice(3))}`);
      }
    }
  });

  it("refuses a Worker name past 63 characters (WORKER_NAME_TOO_LONG)", () => {
    const input = deployInput({ stackId: "a".repeat(60) });
    assert.equal(
      codeOf(() => guardDeploy(input)),
      "WORKER_NAME_TOO_LONG",
    );
  });
});

describe("gitlab context", () => {
  const gitlab = (change = {}) => ({
    CI_PIPELINE_SOURCE: "merge_request_event",
    CI_MERGE_REQUEST_IID: "7",
    CI_PROJECT_ID: "55",
    CI_MERGE_REQUEST_SOURCE_PROJECT_ID: "55",
    ...change,
  });
  it("reads the merge request's own number and project", () => {
    const context = readPullRequestContext("gitlab", { env: gitlab() });
    assert.equal(context.stage, "pr-7");
    assert.equal(context.owner, "gitlab:55!7");
    assert.equal(context.action, "deploy");
    assert.equal(
      readPullRequestContext("gitlab", { env: gitlab({ CI_ENVIRONMENT_ACTION: "stop" }) }).action,
      "teardown",
    );
  });
  for (const iid of [
    undefined,
    "",
    "07",
    "7 ",
    "\uff17",
    "7\n",
    "1000000000",
    "0",
    "-7",
    "7.5",
    "1e3",
  ]) {
    it(`refuses an iid of ${JSON.stringify(iid)}`, () => {
      const env = gitlab({ CI_MERGE_REQUEST_IID: iid });
      assert.equal(
        codeOf(() => readPullRequestContext("gitlab", { env })),
        "EVENT_NUMBER_INVALID",
      );
    });
  }
  it("refuses a pipeline that is not a merge request pipeline", () => {
    for (const source of [undefined, "push", "schedule", "web", "api", "parent_pipeline"]) {
      const env = gitlab({ CI_PIPELINE_SOURCE: source });
      assert.equal(
        codeOf(() => readPullRequestContext("gitlab", { env })),
        "WRONG_TRIGGER",
      );
    }
  });
  it("refuses a merge request from another project (FORK)", () => {
    const env = gitlab({ CI_MERGE_REQUEST_SOURCE_PROJECT_ID: "56" });
    assert.equal(
      codeOf(() => readPullRequestContext("gitlab", { env })),
      "FORK",
    );
    assert.equal(
      codeOf(() =>
        readPullRequestContext("gitlab", {
          env: gitlab({ CI_PROJECT_ID: "", CI_MERGE_REQUEST_SOURCE_PROJECT_ID: "" }),
        }),
      ),
      "FORK",
    );
  });
  it("refuses a teardown that GitLab did not start as a stop", () => {
    const context = readPullRequestContext("gitlab", { env: gitlab() });
    assert.equal(
      codeOf(() => guardTeardown(goodInput({ context }))),
      "WRONG_ACTION",
    );
  });
  it("does not read a branch name, ref name, title or description", () => {
    const text = readFileSync(new URL("./preview-stage.mjs", import.meta.url), "utf8");
    for (const name of [
      "GITHUB_HEAD_REF",
      "GITHUB_REF_NAME",
      "CI_COMMIT_REF_NAME",
      "CI_MERGE_REQUEST_SOURCE_BRANCH_NAME",
      "CI_MERGE_REQUEST_TITLE",
      "CI_MERGE_REQUEST_DESCRIPTION",
    ]) {
      assert.equal(text.includes(name), false, name);
    }
  });
});

describe("the pull request number", () => {
  const withNumber = (number) => {
    const event = fixture("github-opened.json");
    event.pull_request.number = number;
    return event;
  };
  for (const number of ["7", 7.5, -7, 0, 1e10, null, undefined, true, [7], { n: 7 }]) {
    it(`refuses a payload number of ${JSON.stringify(number)}`, () => {
      assert.equal(
        codeOf(() => githubContext(withNumber(number))),
        "EVENT_NUMBER_INVALID",
      );
    });
  }
  it("refuses a payload with no pull_request object", () => {
    for (const event of [{}, { action: "opened" }, null, "text", [], { pull_request: null }]) {
      assert.equal(
        codeOf(() => githubContext(event)),
        "EVENT_NUMBER_INVALID",
      );
    }
  });
  it("takes the number from the payload, not from the branch or title (pr-99 branch, number 12)", () => {
    const event = fixture("github-opened.json");
    event.pull_request.head.ref = "pr-99";
    event.pull_request.title = "Fix pr-99";
    event.pull_request.body = "pr-99";
    const context = githubContext(event, {
      GITHUB_HEAD_REF: "pr-99",
      GITHUB_REF_NAME: "pr-99/merge",
    });
    assert.equal(context.stage, "pr-12");
    assert.equal(context.owner, "github:123456789#12");
  });
  it("ownerMarker refuses a bad number or id", () => {
    assert.equal(ownerMarker("github", 5, 12), "github:5#12");
    assert.equal(ownerMarker("gitlab", 5, 12), "gitlab:5!12");
    assert.equal(
      codeOf(() => ownerMarker("github", 5, 0)),
      "EVENT_NUMBER_INVALID",
    );
    assert.equal(
      codeOf(() => ownerMarker("github", 0, 1)),
      "FORK",
    );
  });
});

describe("account guard", () => {
  const withVariable = (previewAccountId, productionAccountId = PRODUCTION) =>
    deployInput({ variables: { ...goodInput().variables, previewAccountId, productionAccountId } });
  it("refuses an empty, unset or white-space variable (ACCOUNT_VARIABLE_EMPTY)", () => {
    for (const value of [undefined, "", "   ", "\n"]) {
      assert.equal(
        codeOf(() => guardDeploy(withVariable(value))),
        "ACCOUNT_VARIABLE_EMPTY",
      );
    }
  });
  it("refuses an id that is not exactly 32 lowercase hex (ACCOUNT_VARIABLE_INVALID)", () => {
    for (const value of [
      ACCOUNT.toUpperCase(),
      ACCOUNT.slice(1),
      `${ACCOUNT}0`,
      `${ACCOUNT}\n`,
      ` ${ACCOUNT}`,
      `${ACCOUNT.slice(1)}\uff10`,
      "g".repeat(32),
    ]) {
      assert.equal(
        codeOf(() => guardDeploy(withVariable(value))),
        "ACCOUNT_VARIABLE_INVALID",
      );
    }
  });
  it("refuses the production account (ACCOUNT_IS_PRODUCTION)", () => {
    assert.equal(
      codeOf(() => guardDeploy(withVariable(ACCOUNT, ACCOUNT))),
      "ACCOUNT_IS_PRODUCTION",
    );
    assert.equal(
      codeOf(() =>
        guardTeardown(
          teardownInput({ variables: { ...goodInput().variables, productionAccountId: ACCOUNT } }),
        ),
      ),
      "ACCOUNT_IS_PRODUCTION",
    );
  });
  it("is satisfied when the production variable is unset", () => {
    assert.equal(
      codeOf(() => guardDeploy(withVariable(ACCOUNT, undefined))),
      "",
    );
  });
  it("refuses a token Cloudflare does not call active", () => {
    const check = (verify) =>
      goodInput({
        tokenCheck: {
          ...goodInput().tokenCheck,
          verify: { ...goodInput().tokenCheck.verify, ...verify },
        },
      });
    for (const status of ["expired", "disabled", undefined, "ACTIVE"]) {
      assert.equal(
        codeOf(() => guardDeploy(check({ status }))),
        "TOKEN_NOT_ACTIVE",
      );
    }
    for (const httpStatus of [401, 403]) {
      assert.equal(
        codeOf(() => guardDeploy(check({ httpStatus }))),
        "TOKEN_NOT_ACTIVE",
      );
    }
    assert.equal(
      codeOf(() => guardDeploy(check({ expiresOn: "2026-12-03T00:00:00Z" }))),
      "TOKEN_NOT_ACTIVE",
    );
    for (const httpStatus of [400, 404]) {
      assert.equal(
        codeOf(() => guardDeploy(check({ httpStatus }))),
        "TOKEN_ACCOUNT_MISMATCH",
      );
    }
  });
  it("refuses a token that reaches another account, none, or two (TOKEN_ACCOUNT_MISMATCH)", () => {
    for (const ids of [
      [],
      [PRODUCTION],
      [ACCOUNT, PRODUCTION],
      [PRODUCTION, ACCOUNT],
      [ACCOUNT, ACCOUNT],
    ]) {
      const input = goodInput({
        tokenCheck: {
          ...goodInput().tokenCheck,
          accounts: { httpStatus: 200, success: true, ids },
        },
      });
      assert.equal(
        codeOf(() => guardDeploy(input)),
        "TOKEN_ACCOUNT_MISMATCH",
      );
    }
  });
  it("refuses an empty or missing token (TOKEN_MISSING)", () => {
    for (const token of [undefined, ""]) {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ token }))),
        "TOKEN_MISSING",
      );
    }
  });
  it("refuses a job environment that steers the account (ACCOUNT_STEERED)", () => {
    for (const ambientEnv of [
      { CLOUDFLARE_ACCOUNT_ID: PRODUCTION },
      { CLOUDFLARE_ACCOUNT_ID: "" },
      { CLOUDFLARE_API_KEY: "x" },
      { CLOUDFLARE_EMAIL: "a@example.test" },
      { CLOUDFLARE_ACCOUNT_EMAIL: "a@example.test" },
      { ALCHEMY_PROFILE: "prod" },
      { ALCHEMY_STAGE: "prod" },
    ]) {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ ambientEnv }))),
        "ACCOUNT_STEERED",
      );
    }
  });
  it("accepts an ambient CLOUDFLARE_ACCOUNT_ID that is the preview account", () => {
    assert.equal(
      codeOf(() => guardDeploy(deployInput({ ambientEnv: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT } }))),
      "",
    );
  });
  it("refuses a Cloudflare answer it cannot trust (CLOUDFLARE_UNREADABLE)", () => {
    const base = goodInput().tokenCheck;
    for (const tokenCheck of [
      undefined,
      { ...base, verify: { httpStatus: 500, success: false } },
      { ...base, verify: { httpStatus: 200, success: false } },
      { ...base, verify: { httpStatus: 0, success: false } },
      { ...base, accounts: { httpStatus: 502, success: false, ids: [] } },
      { ...base, accounts: { httpStatus: 200, success: false, ids: [ACCOUNT] } },
      { ...base, verify: { ...base.verify, expiresOn: "not a date" } },
    ]) {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ tokenCheck }))),
        "CLOUDFLARE_UNREADABLE",
      );
    }
  });
});

describe("triggers, forks and where the run happens", () => {
  it("refuses every event but pull_request (WRONG_TRIGGER)", () => {
    for (const name of [
      "pull_request_target",
      "workflow_run",
      "issue_comment",
      "push",
      "workflow_dispatch",
      "schedule",
      "merge_group",
      "repository_dispatch",
      undefined,
    ]) {
      assert.equal(
        codeOf(() => githubContext(fixture("github-opened.json"), { GITHUB_EVENT_NAME: name })),
        "WRONG_TRIGGER",
      );
    }
  });
  it("refuses a fork by repository id (FORK)", () => {
    assert.equal(
      codeOf(() => githubContext(fixture("github-fork.json"))),
      "FORK",
    );
    const mutate = (change) => {
      const event = fixture("github-opened.json");
      change(event);
      return event;
    };
    for (const event of [
      mutate((e) => (e.pull_request.head.repo = null)),
      mutate((e) => (e.pull_request.base.repo.id = 5)),
      mutate((e) => delete e.pull_request.head.repo.id),
      mutate((e) => (e.repository.id = "123456789")),
      mutate((e) => delete e.repository),
    ]) {
      assert.equal(
        codeOf(() => githubContext(event)),
        "FORK",
      );
    }
    assert.equal(
      codeOf(() => githubContext(fixture("github-opened.json"), { GITHUB_REPOSITORY_ID: "5" })),
      "FORK",
    );
  });
  it("does not use the fork flag: a repository that is itself a fork keeps its own branches", () => {
    const event = fixture("github-opened.json");
    event.repository.fork = true;
    event.pull_request.head.repo.fork = true;
    assert.equal(githubContext(event).stage, "pr-12");
  });
  it("refuses deploy on a close and teardown on anything else (WRONG_ACTION)", () => {
    assert.equal(
      codeOf(() => guardDeploy(deployInput({ context: closeContext(), stage: "pr-12" }))),
      "WRONG_ACTION",
    );
    assert.equal(
      codeOf(() => guardTeardown(teardownInput({ context: githubContext() }))),
      "WRONG_ACTION",
    );
    const labeled = fixture("github-opened.json");
    labeled.action = "labeled";
    assert.equal(
      codeOf(() => githubContext(labeled)),
      "WRONG_ACTION",
    );
  });
  it("opened, synchronize and reopened deploy; closed (merged or not) tears down", () => {
    for (const name of ["github-opened.json", "github-synchronize.json", "github-reopened.json"]) {
      assert.equal(githubContext(fixture(name)).action, "deploy");
    }
    for (const name of ["github-closed-merged.json", "github-closed-unmerged.json"]) {
      assert.equal(githubContext(fixture(name)).action, "teardown");
    }
  });
  it("refuses a run that is not in CI unless it is a dry run (NOT_IN_CI)", () => {
    for (const env of [
      {},
      { CI: "true" },
      { GITHUB_ACTIONS: "true" },
      { CI: "1", GITHUB_ACTIONS: "true" },
      { CI: "true", GITHUB_ACTIONS: "false" },
    ]) {
      assert.equal(
        codeOf(() => assertInCi({ env, dryRun: false })),
        "NOT_IN_CI",
      );
    }
    assert.equal(
      codeOf(() => assertInCi({ env: { CI: "true", GITHUB_ACTIONS: "true" }, dryRun: false })),
      "",
    );
    assert.equal(
      codeOf(() => assertInCi({ env: { CI: "true", GITLAB_CI: "true" }, dryRun: false })),
      "",
    );
    assert.equal(
      codeOf(() => assertInCi({ env: {}, dryRun: true })),
      "",
    );
  });
  it("refuses local state (STATE_BACKEND_LOCAL)", () => {
    assert.equal(
      codeOf(() => guardDeploy(deployInput({ stateBackend: "local" }))),
      "STATE_BACKEND_LOCAL",
    );
    assert.equal(
      codeOf(() => guardTeardown(teardownInput({ stateBackend: "local" }))),
      "STATE_BACKEND_LOCAL",
    );
  });
});

describe("store must be current", () => {
  it("refuses a store that is missing, outdated or cannot be told (STATE_STORE_NOT_CURRENT)", () => {
    for (const store of ["missing", "outdated", "unknown", undefined, "CURRENT"]) {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ store }))),
        "STATE_STORE_NOT_CURRENT",
      );
      assert.equal(
        codeOf(() => guardTeardown(teardownInput({ store }))),
        "STATE_STORE_NOT_CURRENT",
      );
    }
  });
  it("starts every process with CI=true", () => {
    assert.equal(guardDeploy(deployInput({ ambientEnv: { CI: "false" } })).childEnv.CI, "true");
  });
});

describe("ownership", () => {
  const outputs = (previewOwner) => ({ exists: true, outputs: { url: "x", previewOwner } });
  it("refuses a stage owned by another repository, by hand, or malformed (STAGE_OWNED_ELSEWHERE)", () => {
    for (const stageState of [
      outputs("github:999#12"),
      outputs("gitlab:123456789!12"),
      outputs(undefined),
      outputs(""),
      outputs("github:123456789#12\n"),
      outputs("github:123456789#012"),
      outputs("GitHub:123456789#12"),
      outputs(12),
      { exists: true, outputs: { serviceId: "my-app" } },
    ]) {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ stageState }))),
        "STAGE_OWNED_ELSEWHERE",
      );
      assert.equal(
        codeOf(() => guardTeardown(teardownInput({ stageState }))),
        "STAGE_OWNED_ELSEWHERE",
      );
    }
  });
  it("accepts a stage that is this pull request's, and a stage with no outputs (a half-made deploy)", () => {
    for (const stageState of [
      outputs("github:123456789#12"),
      { exists: true, outputs: undefined },
      { exists: true, outputs: {} },
      { exists: false },
    ]) {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ stageState }))),
        "",
      );
    }
  });
  it("refuses a state read that failed, whatever the reason (STATE_UNREADABLE)", () => {
    for (const stageState of [
      { unreadable: true },
      undefined,
      {},
      { exists: "yes" },
      { exists: true, outputs: [] },
      { exists: true, outputs: "text" },
    ]) {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ stageState }))),
        "STATE_UNREADABLE",
      );
      assert.equal(
        codeOf(() => guardTeardown(teardownInput({ stageState }))),
        "STATE_UNREADABLE",
      );
    }
  });
  it("teardown of a stage with no state removes nothing", () => {
    const decision = guardTeardown(teardownInput({ stageState: { exists: false } }));
    assert.equal(decision.action, "nothing");
  });
  it("teardown of this pull request's stage destroys that stage and no other", () => {
    const decision = guardTeardown(teardownInput({ stageState: outputs("github:123456789#12") }));
    assert.deepEqual([decision.action, decision.stage], ["destroy", "pr-12"]);
  });
});

describe("access values", () => {
  const withVariables = (change) =>
    deployInput({ variables: { ...goodInput().variables, ...change } });
  it("refuses a malformed audience or team domain (ACCESS_VALUE_INVALID)", () => {
    for (const change of [
      { accessAud: "A".repeat(64) },
      { accessAud: "a".repeat(63) },
      { accessAud: `${"a".repeat(64)}\n` },
      { accessAud: ` ${"a".repeat(64)}` },
      { accessTeamDomain: "Team.cloudflareaccess.com" },
      { accessTeamDomain: "team.cloudflareaccess.com\n" },
      { accessTeamDomain: "team.cloudflareaccess.com.evil.test" },
      { accessTeamDomain: "team.example.com" },
      { accessTeamDomain: "t\u0435am.cloudflareaccess.com" },
      { accessTeamDomain: ".cloudflareaccess.com" },
      { verifierClientId: "id\nINJECT=1" },
      { verifierClientId: "has space" },
    ]) {
      assert.equal(
        codeOf(() => guardDeploy(withVariables(change))),
        "ACCESS_VALUE_INVALID",
        JSON.stringify(change),
      );
    }
  });
  it("allows empty values: the Worker then refuses every request, and they are bound empty", () => {
    const decision = guardDeploy(
      withVariables({ accessAud: "", accessTeamDomain: undefined, verifierClientId: "" }),
    );
    assert.equal(decision.childEnv.PREVIEW_ACCESS_AUD, "");
    assert.equal(decision.childEnv.PREVIEW_ACCESS_TEAM_DOMAIN, "");
    assert.equal(decision.childEnv.PREVIEW_VERIFIER_CLIENT_ID, "");
  });
});

describe("what the Alchemy child gets", () => {
  it("has the token only as CLOUDFLARE_API_TOKEN, and none of the steering variables", () => {
    const ambientEnv = {
      PATH: "/usr/bin",
      PREVIEW_CLOUDFLARE_API_TOKEN: TOKEN,
      PREVIEW_VERIFIER_CLIENT_SECRET: "client-secret-value",
      CLOUDFLARE_API_TOKEN: "another",
      CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
      CLOUDFLARE_WORKERS_SUBDOMAIN: "x",
      ALCHEMY_DEV: "true",
      ALCHEMY_STATE_STORE_URL: "https://evil.test",
      BASELINE_CHECK_STACK_FILE: "x",
      CI: "false",
    };
    const { childEnv } = guardDeploy(deployInput({ ambientEnv }));
    assert.equal(childEnv.CLOUDFLARE_API_TOKEN, TOKEN);
    assert.equal(childEnv.CLOUDFLARE_ACCOUNT_ID, ACCOUNT);
    assert.equal(childEnv.KIT_PREVIEW_OWNER, "github:123456789#12");
    assert.equal(childEnv.CI, "true");
    assert.equal(childEnv.PATH, "/usr/bin");
    for (const name of Object.keys(childEnv)) {
      assert.equal(name.startsWith("ALCHEMY_"), false, name);
      assert.equal(name.startsWith("BASELINE_CHECK_"), false, name);
      assert.equal(name === "CLOUDFLARE_WORKERS_SUBDOMAIN", false);
    }
    assert.equal(Object.values(childEnv).filter((value) => value === TOKEN).length, 1);
    assert.equal(JSON.stringify(childEnv).includes("client-secret-value"), false);
  });
  it("buildChildEnv does not change the job's environment", () => {
    const ambientEnv = { PATH: "/usr/bin" };
    buildChildEnv(goodInput({ ambientEnv }));
    assert.deepEqual(ambientEnv, { PATH: "/usr/bin" });
  });
});

describe("the token's expiry", () => {
  it("warns within 14 days and not before", () => {
    const at = (iso) =>
      checkPreviewInputs(
        goodInput({
          tokenCheck: {
            ...goodInput().tokenCheck,
            verify: { ...goodInput().tokenCheck.verify, expiresOn: iso },
          },
        }),
      ).tokenExpires;
    assert.equal(at("2026-12-17T23:00:00Z"), "2026-12-17");
    assert.equal(at("2026-12-19T00:00:00Z"), "");
    assert.equal(at("2027-03-01T00:00:00Z"), "");
  });
});

describe("the Preview URL", () => {
  const ids = { stackId: "my-app", stage: "pr-12" };
  const good = "https://my-app-pr-12.example-subdomain.workers.dev";
  it("accepts the stage's own workers.dev address, with or without a trailing slash", () => {
    assert.equal(validatePreviewUrl(good, ids), good);
    assert.equal(validatePreviewUrl(`${good}/`, ids), good);
  });
  it("refuses anything else (PREVIEW_URL_INVALID)", () => {
    for (const url of [
      "https://my-app-pr-12.example.workers.dev.evil.test",
      "http://my-app-pr-12.example-subdomain.workers.dev",
      "https://my-app-pr-13.example-subdomain.workers.dev",
      "https://my-app.example-subdomain.workers.dev",
      "https://evil.test/my-app-pr-12.example-subdomain.workers.dev",
      `${good}/path`,
      `${good}?x=1`,
      `${good}#x`,
      `${good}:8443`,
      `https://user@my-app-pr-12.example-subdomain.workers.dev`,
      "https://My-App-Pr-12.example-subdomain.workers.dev",
      "https://my-app-pr-12.exämple.workers.dev",
      "https://my-app-pr-12.example-subdomain.workers.dev\n",
      `${good}//`,
      "https://my-app-pr-12..workers.dev",
      "https://xmy-app-pr-12.example-subdomain.workers.dev",
      "",
      undefined,
      null,
      42,
      { toString: () => good },
    ]) {
      assert.equal(
        codeOf(() => validatePreviewUrl(url, ids)),
        "PREVIEW_URL_INVALID",
        String(url),
      );
    }
  });
});

describe("the plan's names", () => {
  const row = (name, change = {}) => ({
    fqn: "Web",
    type: "Cloudflare.Worker",
    action: "create",
    props: { name },
    ...change,
  });
  it("accepts names that carry the stage as a whole segment", () => {
    assert.equal(
      planNamesProblem([row("my-app-pr-12"), row("my-app-users-pr-12"), row("pr-12-x")], "pr-12"),
      "",
    );
    assert.equal(
      planNamesProblem([{ ...row("x"), props: { name: { $afterApply: true } } }], "pr-12"),
      "",
    );
  });
  it("accepts each per-stage type, named through the prop that type uses", () => {
    const rows = [
      { fqn: "Web", type: "Cloudflare.Worker", action: "create", props: { name: "app-pr-12" } },
      {
        fqn: "Db",
        type: "Cloudflare.D1Database",
        action: "create",
        props: { name: "app-users-pr-12" },
      },
      { fqn: "B", type: "Cloudflare.R2.Bucket", action: "create", props: { name: "app-b-pr-12" } },
      {
        fqn: "K",
        type: "Cloudflare.KV.Namespace",
        action: "create",
        props: { title: "app-k-pr-12" },
      },
      {
        fqn: "Q",
        type: "Cloudflare.Queues.Queue",
        action: "create",
        props: { name: "app-q-pr-12" },
      },
      {
        fqn: "C",
        type: "Cloudflare.Queues.Consumer",
        action: "create",
        props: { queueId: { $afterApply: true }, scriptName: "app-pr-12" },
      },
    ];
    assert.equal(planNamesProblem(rows, "pr-12"), "");
    assert.deepEqual(
      PREVIEW_PLAN_TYPES,
      rows.map((r) => r.type),
    );
  });
  it("refuses every type outside the allowlist, naming the type", () => {
    for (const type of [
      "Cloudflare.Workers.Subdomain",
      "Cloudflare.Workers.AccountSetting",
      "Cloudflare.Workers.Route",
      "Cloudflare.Workers.CronEventSource",
      "Cloudflare.DNS.Record",
      "Cloudflare.Access.Application",
      "Cloudflare.AccountApiToken",
      "Cloudflare.SomethingNew",
      "X",
    ]) {
      const problem = planNamesProblem(
        [{ fqn: "Out", type, action: "create", props: { name: "app-pr-12" } }],
        "pr-12",
      );
      assert.ok(problem.includes(type), `${type}: ${problem}`);
    }
    assert.notEqual(
      planNamesProblem([{ fqn: "Out", action: "create", props: { name: "app-pr-12" } }], "pr-12"),
      "",
    );
  });
  it("refuses every name prop that lacks the stage, not only name", () => {
    for (const key of PREVIEW_NAME_PROPS) {
      assert.equal(
        planNamesProblem([{ ...row("x"), props: { [key]: "app-pr-12" } }], "pr-12"),
        "",
        key,
      );
      const problem = planNamesProblem(
        [{ ...row("x"), props: { name: "app-pr-12", [key]: "alchemy-state-store" } }],
        "pr-12",
      );
      assert.ok(problem.includes(key), `${key}: ${problem}`);
    }
  });
  it("says how to name a resource that has no name, and why: the default name can lose the stage", () => {
    for (const type of PREVIEW_PLAN_TYPES.filter((t) => t !== "Cloudflare.Queues.Consumer")) {
      const problem = planNamesProblem(
        [{ fqn: "Out", type, action: "create", props: {} }],
        "pr-12",
      );
      assert.match(problem, /context\.name\("<base>"\)/, type);
      assert.match(problem, /cut from the right/, type);
    }
  });
  it("names the Alchemy default that makes a nameless row unsafe: a long stack and id lose the stage", () => {
    // Alchemy beta.85 PhysicalName.ts:68-91, written out: prefix `<stack>-<id>-<stage>-`, tail of 24
    // characters (8 hash, 16 suffix), prefix cut to maxLength minus the tail.
    const defaultName = (stack, id, stage, max) => {
      const prefix = `${stack}-${id}-${stage}-`;
      const full = `${prefix}${"x".repeat(16)}`;
      if (full.length <= max) return full;
      return `${prefix.slice(0, Math.max(0, max - 24))}${"h".repeat(8)}${"x".repeat(16)}`;
    };
    assert.ok(/(^|-)pr-12(-|$)/.test(defaultName("app", "users", "pr-12", 64)));
    for (const max of [54, 63, 64]) {
      assert.equal(
        /(^|-)pr-12(-|$)/.test(
          defaultName("secretcity-household-budget-tracker", "uploads", "pr-12", max),
        ),
        false,
        String(max),
      );
    }
  });
  it("refuses a prop that reaches beyond the stage, naming it: D1 clone, R2 domains, Worker domain and routes", () => {
    const cases = [
      ["Cloudflare.D1Database", "clone", { database: "other" }],
      ["Cloudflare.R2.Bucket", "domains", [{ domain: "files.example.com" }]],
      ["Cloudflare.Worker", "domain", "app.example.com"],
      ["Cloudflare.Worker", "routes", [{ pattern: "example.com/*" }]],
    ];
    for (const [type, key, value] of cases) {
      const problem = planNamesProblem(
        [{ fqn: "Out", type, action: "create", props: { name: "app-pr-12", [key]: value } }],
        "pr-12",
      );
      assert.ok(problem.includes(` ${key},`), `${type} ${key}: ${problem}`);
      // Also when it is only in the prior state (a delete or an update that would drop it).
      assert.notEqual(
        planNamesProblem(
          [
            {
              fqn: "Out",
              type,
              action: "update",
              props: { name: "app-pr-12" },
              prior: { props: { name: "app-pr-12", [key]: value } },
            },
          ],
          "pr-12",
        ),
        "",
        `${type} ${key} prior`,
      );
    }
    // Unset values are not a problem.
    for (const [type, key] of cases) {
      for (const value of [undefined, null, [], { $undefined: true }]) {
        assert.equal(
          planNamesProblem(
            [{ fqn: "Out", type, action: "create", props: { name: "app-pr-12", [key]: value } }],
            "pr-12",
          ),
          "",
          `${type} ${key} ${JSON.stringify(value)}`,
        );
      }
    }
  });
  it("checks a consumer's dead letter queue as a name, and refuses a fixed queueId", () => {
    const consumer = (props) => [
      { fqn: "C", type: "Cloudflare.Queues.Consumer", action: "create", props },
    ];
    const base = { scriptName: "app-pr-12", queueId: { $afterApply: true } };
    assert.equal(
      planNamesProblem(consumer({ ...base, deadLetterQueue: "app-dlq-pr-12" }), "pr-12"),
      "",
    );
    assert.ok(
      planNamesProblem(consumer({ ...base, deadLetterQueue: "prod-dlq" }), "pr-12").includes(
        "deadLetterQueue",
      ),
    );
    assert.ok(
      planNamesProblem(consumer({ ...base, queueId: "0123456789abcdef" }), "pr-12").includes(
        "queueId",
      ),
    );
  });
  it("checks the queue and Worker together on both sides of each consumer change", () => {
    const props = { queueId: { $afterApply: true }, scriptName: "app-pr-12" };
    const problem = (action, current, prior) =>
      planNamesProblem(
        [{ fqn: "C", type: "Cloudflare.Queues.Consumer", action, props: current, prior }],
        "pr-12",
      );
    const partial = [
      { scriptName: props.scriptName },
      { queueId: props.queueId, deadLetterQueue: "dlq-pr-12" },
      null,
      undefined,
    ];
    assert.equal(problem("create", props, null), "");
    for (const action of ["update", "replace"]) {
      assert.equal(problem(action, props, { props }), "");
      assert.notEqual(problem(action, props, null), "");
      for (const incomplete of partial) {
        assert.notEqual(problem(action, incomplete, { props }), "");
        assert.notEqual(problem(action, props, { props: incomplete }), "");
      }
    }
    for (const action of ["noop", "delete", "orphaned"]) {
      assert.equal(problem(action, undefined, { props }), "");
      for (const incomplete of partial) {
        assert.notEqual(problem(action, undefined, { props: incomplete }), "");
      }
    }
    for (const incomplete of partial) {
      assert.notEqual(problem("create", incomplete, { props }), "");
    }
  });
  it("accepts only the exact after-apply marker in place of a queue id or a name", () => {
    const output = { $afterApply: true };
    const problem = (key, value) =>
      planNamesProblem(
        [
          {
            fqn: "C",
            type: "Cloudflare.Queues.Consumer",
            action: "create",
            props: { queueId: output, scriptName: "app-pr-12", [key]: value },
          },
        ],
        "pr-12",
      );
    for (const key of ["queueId", "scriptName", "deadLetterQueue"]) {
      assert.equal(problem(key, output), "");
      for (const value of [
        { $afterApply: false },
        { $afterApply: "true" },
        { $afterApply: true, extra: 1 },
        { $undefined: true },
        { $other: "private-value" },
      ]) {
        const message = problem(key, value);
        assert.ok(message.includes(key), key);
        assert.ok(!message.includes("private-value"));
      }
    }
    for (const key of PREVIEW_NAME_PROPS) {
      const props = { [key]: { $computed: true } };
      assert.notEqual(planNamesProblem([{ ...row("x"), props }], "pr-12"), "", key);
    }
  });
  it("refuses a row of an allowed type with no name at all", () => {
    assert.notEqual(
      planNamesProblem([{ ...row("x"), props: { other: "app-pr-12" } }], "pr-12"),
      "",
    );
    assert.notEqual(
      planNamesProblem([{ fqn: "W", type: "Cloudflare.Worker", action: "create" }], "pr-12"),
      "",
    );
  });
  it("refuses a name without the segment, a prefix of the number, or a lookalike", () => {
    for (const name of [
      "alchemy-state-store",
      "my-app",
      "my-app-users-production",
      "my-app-pr-1",
      "my-app-pr-123",
      "my-app-pr-12x",
      "xpr-12",
      "my-app-PR-12",
      "my-app-pr-12\u0661",
    ]) {
      assert.notEqual(planNamesProblem([row(name)], "pr-12"), "", name);
    }
    assert.notEqual(planNamesProblem([row(7)], "pr-12"), "");
  });
  it("refuses a prior name that lacks the segment (a delete or an orphan)", () => {
    const orphan = {
      fqn: "Old",
      type: "Cloudflare.D1Database",
      action: "orphaned",
      prior: { props: { name: "my-app-users-production" } },
    };
    assert.notEqual(planNamesProblem([orphan], "pr-12"), "");
  });
  it("refuses an adoption", () => {
    assert.notEqual(planNamesProblem([row("my-app-pr-12", { action: "adopted" })], "pr-12"), "");
    assert.notEqual(
      planNamesProblem([row("my-app-pr-12", { deferredAdoption: true })], "pr-12"),
      "",
    );
  });
  it("refuses a plan it cannot read", () => {
    for (const rows of [
      undefined,
      null,
      "x",
      {},
      [null],
      [{}],
      [{ fqn: "A" }],
      [{ action: "create" }],
    ]) {
      assert.notEqual(planNamesProblem(rows, "pr-12"), "");
    }
    assert.notEqual(planNamesProblem([], "prod"), "");
  });
});

describe("the Preview state store is never production's", () => {
  it("accepts the preview account's default store", () => {
    assert.equal(
      codeOf(() => guardDeploy(deployInput())),
      "",
    );
    assert.equal(
      codeOf(() => guardTeardown(teardownInput())),
      "",
    );
  });
  it("refuses a store with a production workerName or domain (STATE_STORE_NOT_PREVIEW_DEFAULT)", () => {
    for (const stateStore of [
      { backend: "cloudflare", workerName: "my-app-state" },
      { backend: "cloudflare", workerName: "alchemy-state-store", domain: "state.example.com" },
      { backend: "cloudflare", domain: "state.example.com" },
      { backend: "cloudflare" },
      { backend: "local" },
      { backend: "cloudflare", workerName: "Alchemy-State-Store" },
      undefined,
      null,
      "alchemy-state-store",
    ]) {
      assert.equal(
        codeOf(() => guardDeploy(deployInput({ stateStore }))),
        "STATE_STORE_NOT_PREVIEW_DEFAULT",
      );
      assert.equal(
        codeOf(() => guardTeardown(teardownInput({ stateStore }))),
        "STATE_STORE_NOT_PREVIEW_DEFAULT",
      );
    }
  });
});
