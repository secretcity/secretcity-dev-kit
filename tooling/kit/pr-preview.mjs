// `vp run pr-preview -- <deploy|teardown> [--dry-run]`: deploys or removes the Preview of one pull
// request in the preview account (docs/design/pr-previews.md is the contract; docs/previews.md says
// how a person sets it up).
//
// It reads everything from the environment and the event payload. It takes no stage, number,
// account or URL on its command line, and no flag skips a guard. The guards (preview-stage.mjs) run
// before any Alchemy process starts, and only the guards' own `childEnv` reaches one: the token is
// mapped to CLOUDFLARE_API_TOKEN there and nowhere else.
//
// Everything that touches the world is a function in `deps` (fetch, run, readFile, appendFile, now),
// so the tests drive it without a network or an Alchemy process.
//
// Exit codes: 0 done (including "nothing to remove"), 1 a step failed after every guard passed,
// 2 usage, 3 refused by a guard (`REFUSED <CODE>: <sentence>`).
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readManifest, stateReadOutcome } from "./deploy-steps.mjs";
import {
  PREVIEW_STATE_STORE,
  PreviewGuardError,
  REFUSALS,
  assertInCi,
  buildChildEnv,
  checkPreviewInputs,
  guardDeploy,
  guardTeardown,
  previewWorkerName,
  readPullRequestContext,
  validatePreviewUrl,
} from "./preview-stage.mjs";
import {
  alchemyInvocation,
  checkStateStore,
  confirmStoreCurrent,
  makeReader,
  readExpectedStoreVersion,
} from "./state-store.mjs";

export const EXIT = Object.freeze({ done: 0, failed: 1, usage: 2, refused: 3 });
/** pr-preview-plan.mjs exits with this when the loaded stack chose a state store other than the default. */
const PLAN_STORE_REFUSED = 4;

/** The variables the guards put in the Alchemy child's environment; a dry run prints their names. */
const CHILD_VARIABLES = [
  "CI",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "KIT_PREVIEW_OWNER",
  "PREVIEW_ACCESS_AUD",
  "PREVIEW_ACCESS_TEAM_DOMAIN",
  "PREVIEW_VERIFIER_CLIENT_ID",
];

/** Codes for a step that failed after the guards passed (not refusals). */
const STEP_FAILURES = Object.freeze({
  PLAN_FAILED: "The plan step failed.",
  DEPLOY_FAILED: "alchemy deploy failed.",
  DESTROY_FAILED: "alchemy destroy failed.",
  NOT_EMPTY_AFTER_DESTROY: REFUSALS.NOT_EMPTY_AFTER_DESTROY,
  OUTPUT_UNREADABLE: "The stage's outputs could not be read after the deploy.",
});

/** What each output may hold; nothing else is ever written, so no value can carry a newline. */
const OUTPUT_PATTERNS = {
  url: /^https:\/\/[a-z0-9.-]{1,200}$/,
  "stopped-at": /^[A-Z_]{0,40}$/,
  "token-expires": /^(?:[0-9]{4}-[0-9]{2}-[0-9]{2})?$/,
  "dry-run": /^(?:true|false)$/,
  removed: /^(?:yes|nothing|no)$/,
};

class StepFailed extends Error {
  constructor(code, detail = "") {
    super(`${STEP_FAILURES[code]}${detail === "" ? "" : ` ${detail}`}`);
    this.code = code;
  }
}

/** The real world: Node's own functions. A test passes its own. */
export function realDeps() {
  return {
    fetch: (...given) => fetch(...given),
    run(invocation, { capture = false } = {}) {
      // An argument array, never a shell.
      const result = spawnSync(invocation.command, invocation.args, {
        env: invocation.env,
        encoding: "utf8",
        shell: false,
        stdio: capture ? ["ignore", "pipe", "pipe"] : ["ignore", "inherit", "inherit"],
        maxBuffer: 64 * 1024 * 1024,
      });
      return {
        status: result.status ?? 1,
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
      };
    },
    readFile: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch {
        return undefined;
      }
    },
    appendFile: (path, text) => appendFileSync(path, text),
    writeFile: (path, text) => writeFileSync(path, text),
    now: () => new Date(),
    out: (line) => console.log(line),
    err: (line) => console.error(line),
    expectedStoreVersion: () => readExpectedStoreVersion(),
  };
}

/** A fetch that answers Cloudflare's reads from a fixture file and refuses anything but a GET. */
export function fixtureFetch(fixture, expectedStoreVersion) {
  const routes = Array.isArray(fixture?.routes) ? fixture.routes : [];
  return async (url, init = {}) => {
    if ((init.method ?? "GET") !== "GET") throw new Error("a dry run makes no write");
    const path = String(url).replace(/^https:\/\/api\.cloudflare\.com\/client\/v4/, "");
    const route = routes.find((candidate) => path.includes(candidate.match));
    const status = route?.status ?? 404;
    const body = JSON.parse(
      JSON.stringify(route?.body ?? { success: false, errors: [] }).replaceAll(
        "$EXPECTED_STORE_VERSION",
        String(expectedStoreVersion),
      ),
    );
    return { status, ok: status >= 200 && status < 300, json: async () => body };
  };
}

function scrubber(secrets) {
  const values = secrets.filter((value) => typeof value === "string" && value.length >= 8);
  return (line) => values.reduce((text, value) => text.replaceAll(value, "***"), String(line));
}

/** Writes outputs after checking each against its pattern (GitHub's file, or GitLab's dotenv file). */
function makeOutputs({ forge, env, deps }) {
  return (values) => {
    let text = "";
    for (const [name, value] of Object.entries(values)) {
      const pattern = OUTPUT_PATTERNS[name];
      if (pattern === undefined || typeof value !== "string" || !pattern.test(value)) {
        throw new Error(`refusing to write output ${name}: not in its expected form`);
      }
      if (forge === "github") text += `${name}=${value}\n`;
      else if (name === "url") text += `PREVIEW_URL=${value}\n`;
    }
    if (text === "") return;
    const path = forge === "github" ? env.GITHUB_OUTPUT : (env.KIT_PREVIEW_DOTENV ?? "preview.env");
    if (typeof path === "string" && path !== "") deps.appendFile(path, text);
  };
}

const usage = "Usage: vp run pr-preview -- <deploy|teardown> [--dry-run]";

/**
 * Runs the script. `argv` is what follows the script name, `env` the job's environment, `root` the
 * repository folder, `deps` the world (see {@link realDeps}). Resolves the exit code.
 */
export async function main({ argv, env, root, deps }) {
  const given = argv.filter((argument) => argument !== "--dry-run");
  const command = given[0];
  if (given.length !== 1 || (command !== "deploy" && command !== "teardown")) {
    deps.err(usage);
    return EXIT.usage;
  }
  const dryRun =
    argv.includes("--dry-run") || env.KIT_PREVIEW_DRY_RUN === "1" || env.ACT === "true";
  const forge = env.GITLAB_CI === "true" ? "gitlab" : "github";
  const scrub = scrubber([env.PREVIEW_CLOUDFLARE_API_TOKEN, env.PREVIEW_VERIFIER_CLIENT_SECRET]);
  const out = (line) => deps.out(scrub(line));
  const err = (line) => deps.err(scrub(line));
  const emit = makeOutputs({ forge, env, deps });
  const tail = { "dry-run": dryRun ? "true" : "false" };
  let tokenExpires = "";

  try {
    assertInCi({ env, dryRun });
    const context = readPullRequestContext(forge, {
      env,
      event: forge === "github" ? readEvent(env, deps) : undefined,
    });
    const wanted = command === "deploy" ? "deploy" : "teardown";
    if (context.action !== wanted) throw new PreviewGuardError("WRONG_ACTION");

    const manifest = readManifestOrExit(root, deps);
    if (manifest === undefined) return EXIT.usage;
    const stage = context.stage;
    const input = {
      stage,
      stackId: manifest.id,
      context,
      variables: variablesFrom(env, manifest),
      token: env.PREVIEW_CLOUDFLARE_API_TOKEN,
      stateBackend: manifest.stateStore.backend,
      // Never service.yaml's store: that one belongs to production's account.
      stateStore: PREVIEW_STATE_STORE,
      ambientEnv: env,
      now: deps.now(),
    };
    const accountId = input.variables.previewAccountId;

    checkPreviewInputs(input, "precheck");
    out(`${command} ${stage} for ${context.owner}${dryRun ? " (dry run)" : ""}`);

    const fixture = dryRun ? readFixture(env, root, deps) : undefined;
    const expectedVersion = deps.expectedStoreVersion();
    const fetchImpl = dryRun ? fixtureFetch(fixture, expectedVersion) : deps.fetch;
    const reader = makeReader({ token: input.token, fetchImpl });

    input.tokenCheck = await gatherTokenCheck(reader, accountId);
    tokenExpires = checkPreviewInputs(input, "token").tokenExpires;
    if (tokenExpires !== "") {
      out(
        `::warning::The Preview token expires on ${tokenExpires}; replace it (docs/previews.md).`,
      );
    }

    input.store = await gatherStore({ reader, accountId, manifest, expectedVersion });
    checkPreviewInputs(input, "store");

    const childEnv = buildChildEnv(input);
    input.stageState = await gatherStageState({ input, manifest, childEnv, fixture, dryRun, deps });
    const decision = command === "deploy" ? guardDeploy(input) : guardTeardown(input);

    if (command === "deploy") {
      await deploy({
        decision,
        input,
        manifest,
        reader,
        accountId,
        expectedVersion,
        dryRun,
        deps,
        out,
      });
      const url = deployedUrl({ decision, input, manifest, dryRun, deps });
      emit({ url, ...tail, "stopped-at": "", "token-expires": tokenExpires });
      return EXIT.done;
    }
    if (decision.action === "nothing") {
      out(decision.reason);
      emit({ removed: "nothing", ...tail, "stopped-at": "", "token-expires": tokenExpires });
      return EXIT.done;
    }
    await teardown({
      decision,
      input,
      manifest,
      reader,
      accountId,
      expectedVersion,
      dryRun,
      deps,
      out,
    });
    emit({ removed: "yes", ...tail, "stopped-at": "", "token-expires": tokenExpires });
    return EXIT.done;
  } catch (error) {
    if (error instanceof PreviewGuardError) {
      err(`REFUSED ${error.code}: ${error.message}`);
      emit({
        "stopped-at": error.code,
        ...tail,
        "token-expires": tokenExpires,
        ...(command === "teardown" ? { removed: "no" } : {}),
      });
      return EXIT.refused;
    }
    if (error instanceof StepFailed) {
      err(`FAILED ${error.code}: ${error.message}`);
      emit({
        "stopped-at": error.code,
        ...tail,
        "token-expires": tokenExpires,
        ...(command === "teardown" ? { removed: "no" } : {}),
      });
      return EXIT.failed;
    }
    err(`FAILED: ${error instanceof Error ? error.message : "an unexpected error"}`);
    return EXIT.failed;
  }
}

function readEvent(env, deps) {
  const path = env.GITHUB_EVENT_PATH;
  const text = typeof path === "string" && path !== "" ? deps.readFile(path) : undefined;
  if (text === undefined) {
    throw new PreviewGuardError("EVENT_NUMBER_INVALID", "The event payload could not be read.");
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new PreviewGuardError("EVENT_NUMBER_INVALID", "The event payload is not JSON.");
  }
}

function readManifestOrExit(root, deps) {
  const text = deps.readFile(join(root, "service.yaml"));
  if (text === undefined) {
    deps.err("service.yaml could not be read.");
    return undefined;
  }
  try {
    const manifest = readManifest(text);
    if (typeof manifest.id !== "string" || manifest.id === "") throw new Error("no id");
    return manifest;
  } catch {
    deps.err("service.yaml could not be read as a kit manifest.");
    return undefined;
  }
}

/** The variables the guards read. A pinned production account in service.yaml counts as production. */
function variablesFrom(env, manifest) {
  const previewAccountId = env.PREVIEW_CLOUDFLARE_ACCOUNT_ID;
  const pinned = typeof manifest.pinnedAccount === "string" ? manifest.pinnedAccount : "";
  return {
    previewAccountId,
    productionAccountId:
      pinned !== "" && pinned === previewAccountId ? pinned : env.PRODUCTION_CLOUDFLARE_ACCOUNT_ID,
    accessTeamDomain: env.PREVIEW_ACCESS_TEAM_DOMAIN,
    accessAud: env.PREVIEW_ACCESS_AUD,
    verifierClientId: env.PREVIEW_VERIFIER_CLIENT_ID,
  };
}

function readFixture(env, root, deps) {
  const path =
    env.KIT_PREVIEW_FIXTURE && env.KIT_PREVIEW_FIXTURE !== ""
      ? env.KIT_PREVIEW_FIXTURE
      : join(root, "tooling/kit/fixtures/pr-preview/cloudflare-ok.json");
  const text = deps.readFile(path);
  if (text === undefined) throw new Error("the dry-run fixture could not be read");
  return JSON.parse(text);
}

/** The reads that say whether the token is active and which accounts it reaches. GETs only. */
async function gatherTokenCheck(reader, accountId) {
  const read = async (path) => {
    try {
      return await reader.get(path);
    } catch {
      return { status: 0, ok: false, body: {} };
    }
  };
  const verify = await read(`/accounts/${accountId}/tokens/verify`);
  const accounts = await read("/accounts?per_page=50");
  const list = Array.isArray(accounts.body?.result) ? accounts.body.result : [];
  const ids = list.map((account) => (typeof account?.id === "string" ? account.id : ""));
  // A second page means the token reaches more accounts than were read: that is more than one.
  if (Number(accounts.body?.result_info?.total_pages ?? 1) > 1) ids.push("(more accounts)");
  return {
    verify: {
      httpStatus: verify.status,
      success: verify.body?.success === true,
      status: verify.body?.result?.status,
      expiresOn: verify.body?.result?.expires_on,
    },
    accounts: { httpStatus: accounts.status, success: accounts.body?.success === true, ids },
  };
}

async function gatherStore({ reader, accountId, manifest, expectedVersion }) {
  try {
    const result = await checkStateStore({
      reader,
      accountId,
      stateStore: PREVIEW_STATE_STORE,
      expectedVersion,
    });
    return result.store;
  } catch {
    return "unknown";
  }
}

async function gatherStageState({ input, manifest, childEnv, fixture, dryRun, deps }) {
  if (dryRun) return fixture?.stageState ?? { exists: false };
  try {
    const path = `${manifest.id}/${input.stage}`;
    const stage = readState(
      deps,
      alchemyInvocation("read", {
        env: childEnv,
        statePath: path,
        recursive: true,
      }),
    );
    if (stage.problem !== undefined) return { unreadable: true };
    if (stage.empty) return { exists: false };
    const outputs = readOutputs(deps, childEnv, path);
    return outputs.unreadable ? { unreadable: true } : { exists: true, outputs: outputs.value };
  } catch {
    return { unreadable: true };
  }
}

function readState(deps, invocation) {
  const result = deps.run(invocation, { capture: true });
  return stateReadOutcome(result);
}

function readOutputs(deps, childEnv, path) {
  const result = deps.run(
    alchemyInvocation("read", { env: childEnv, statePath: `${path}/output` }),
    { capture: true },
  );
  if (result.status !== 0) {
    return /path does not exist/i.test(String(result.stderr ?? ""))
      ? { value: undefined }
      : { unreadable: true };
  }
  // Only an empty answer or the literal `null` means "this stage has no outputs". Anything else must
  // be, once trimmed, exactly one JSON object: a log line, a second value or a truncated write is
  // unreadable, because the owner check must not pass on text it cannot read.
  const text = String(result.stdout ?? "").trim();
  if (text === "" || text === "null") return { value: undefined };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { unreadable: true };
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { unreadable: true };
  }
  return { value: parsed };
}

function describeRun(invocation) {
  return `${invocation.command} ${invocation.args.join(" ")}`;
}

/** Runs one Alchemy command, or in a dry run prints it (variable names only, never a value). */
function runStep({ invocation, dryRun, deps, out }) {
  if (dryRun) {
    out(`DRY RUN: ${describeRun(invocation)} (env: ${CHILD_VARIABLES.join(", ")})`);
    return { status: 0 };
  }
  out(`running: ${describeRun(invocation)}`);
  return deps.run(invocation, { capture: false });
}

async function mintToken({ input, manifest, reader, accountId, expectedVersion }) {
  try {
    return await confirmStoreCurrent({
      stage: input.stage,
      reader,
      accountId,
      stateStore: PREVIEW_STATE_STORE,
      expectedVersion,
    });
  } catch {
    throw new PreviewGuardError("STATE_STORE_NOT_CURRENT");
  }
}

function checkPlan({ stage, childEnv, teardown, dryRun, deps, out }) {
  const plan = runStep({
    invocation: {
      command: "node",
      args: ["tooling/kit/pr-preview-plan.mjs", stage, ...(teardown ? ["--teardown"] : [])],
      env: childEnv,
    },
    dryRun,
    deps,
    out,
  });
  if (plan.status === EXIT.refused) throw new PreviewGuardError("PLAN_TOUCHES_OTHER_NAMES");
  if (plan.status === PLAN_STORE_REFUSED) {
    throw new PreviewGuardError("STATE_STORE_NOT_PREVIEW_DEFAULT");
  }
  if (plan.status !== 0) throw new StepFailed("PLAN_FAILED");
}

async function deploy({
  decision,
  input,
  manifest,
  reader,
  accountId,
  expectedVersion,
  dryRun,
  deps,
  out,
}) {
  const { stage, childEnv } = decision;
  checkPlan({ stage, childEnv, teardown: false, dryRun, deps, out });
  const storeChecked = await mintToken({ input, manifest, reader, accountId, expectedVersion });
  const deployed = runStep({
    invocation: alchemyInvocation("deploy", {
      env: childEnv,
      stateStore: PREVIEW_STATE_STORE,
      storeChecked,
      args: ["--stage", stage],
    }),
    dryRun,
    deps,
    out,
  });
  if (deployed.status !== 0) throw new StepFailed("DEPLOY_FAILED");
}

/** The validated Preview URL: from the stage's outputs, or in a dry run a placeholder of the same shape. */
function deployedUrl({ decision, input, manifest, dryRun, deps }) {
  const stage = decision.stage;
  if (dryRun) {
    const placeholder = `https://${previewWorkerName(manifest.id, stage)}.example-subdomain.workers.dev`;
    return validatePreviewUrl(placeholder, { stackId: manifest.id, stage });
  }
  const outputs = readOutputs(deps, decision.childEnv, `${manifest.id}/${stage}`);
  if (outputs.unreadable || outputs.value === undefined) throw new StepFailed("OUTPUT_UNREADABLE");
  if (outputs.value.previewOwner !== input.context.owner) {
    throw new PreviewGuardError("STAGE_OWNED_ELSEWHERE");
  }
  return validatePreviewUrl(outputs.value.url, { stackId: manifest.id, stage });
}

async function teardown({
  decision,
  input,
  manifest,
  reader,
  accountId,
  expectedVersion,
  dryRun,
  deps,
  out,
}) {
  const { stage, childEnv } = decision;
  checkPlan({ stage, childEnv, teardown: true, dryRun, deps, out });
  const storeChecked = await mintToken({ input, manifest, reader, accountId, expectedVersion });
  const destroyed = runStep({
    invocation: alchemyInvocation("destroy", {
      env: childEnv,
      stateStore: PREVIEW_STATE_STORE,
      storeChecked,
      args: ["--stage", stage],
    }),
    dryRun,
    deps,
    out,
  });
  if (destroyed.status !== 0) throw new StepFailed("DESTROY_FAILED");
  if (dryRun) return;
  const left = await gatherStageState({
    input: { ...input, stage },
    manifest,
    childEnv,
    fixture: undefined,
    dryRun: false,
    deps,
  });
  if (left.exists !== false) {
    throw new StepFailed(
      "NOT_EMPTY_AFTER_DESTROY",
      left.unreadable ? "The state could not be read again." : "",
    );
  }
}

// Started as a script (not imported by a test).
if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  main({ argv: process.argv.slice(2), env: process.env, root, deps: realDeps() }).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`FAILED: ${error instanceof Error ? error.message : "an unexpected error"}`);
      process.exit(EXIT.failed);
    },
  );
}
