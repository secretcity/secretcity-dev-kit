// The guards of pull request Previews (docs/design/pr-previews.md). Pure functions: no file, no
// network, no process, no clock of their own. tooling/kit/pr-preview.mjs gathers the facts
// (the event, Cloudflare's answers, the state store) and these functions decide; every refusal is a
// PreviewGuardError with one code from the design note's table and one plain sentence.
//
// The stage name functions live in @secretcity/app-worker (the Alchemy stack imports them from
// there, so they travel with every app) and are re-exported here. They throw plain errors; the
// guards below turn those into codes.
import {
  MAX_PULL_REQUEST_NUMBER,
  PREVIEW_STAGE_PATTERN,
  isPreviewStage,
  previewStageName,
  previewWorkerName,
} from "../../packages/app-worker/src/stack-stage.mjs";

export {
  MAX_PULL_REQUEST_NUMBER,
  PREVIEW_STAGE_PATTERN,
  isPreviewStage,
  previewStageName,
  previewWorkerName,
};

/** The code of each refusal and its plain sentence. `{…}` marks where a detail is added. */
export const REFUSALS = Object.freeze({
  NOT_IN_CI:
    "This runs only in a CI job (or as a dry run); a person's machine can only dry-run it.",
  WRONG_TRIGGER:
    "Previews run only for a pull request (or merge request) event of this repository.",
  WRONG_ACTION:
    "This event does not call for that step (deploy on a close, or teardown on anything else).",
  FORK: "The pull request comes from a fork or another project, which never gets a Preview or a secret.",
  EVENT_NUMBER_INVALID:
    "The pull request number in the event is not a whole number from 1 to 999999999.",
  STAGE_NOT_PREVIEW:
    "The stage is not exactly pr-<number>; only those stages are deployed or removed.",
  STAGE_NUMBER_MISMATCH: "The stage is not the one named for this pull request's own number.",
  WORKER_NAME_TOO_LONG:
    "The Worker name for this stage is longer than 63 characters; shorten service.yaml id.",
  ACCOUNT_VARIABLE_EMPTY: "PREVIEW_CLOUDFLARE_ACCOUNT_ID is empty or not set.",
  ACCOUNT_VARIABLE_INVALID:
    "PREVIEW_CLOUDFLARE_ACCOUNT_ID is not exactly 32 lowercase hexadecimal characters.",
  ACCOUNT_IS_PRODUCTION: "The preview account id is the production account id.",
  ACCOUNT_STEERED:
    "The job's environment names another Cloudflare account, a global key, an email or an Alchemy profile or stage.",
  TOKEN_MISSING: "PREVIEW_CLOUDFLARE_API_TOKEN is empty or not set.",
  TOKEN_NOT_ACTIVE:
    "Cloudflare says the Preview token is not active (expired, disabled or refused).",
  TOKEN_ACCOUNT_MISMATCH:
    "The Preview token reaches an account other than the preview account, or more than one account.",
  CLOUDFLARE_UNREADABLE:
    "Cloudflare did not answer a read in a way that can be trusted; run it again.",
  ACCESS_VALUE_INVALID:
    "A PREVIEW_ACCESS_* or PREVIEW_VERIFIER_CLIENT_ID value is not in its expected form.",
  STATE_STORE_NOT_CURRENT:
    "The preview account's state store is missing, outdated or cannot be told; a person runs `vp run state:bootstrap` in the preview account.",
  STATE_BACKEND_LOCAL:
    "service.yaml alchemy.stateStore.backend is local, which a CI runner throws away; a Preview needs the account's store.",
  STATE_STORE_NOT_PREVIEW_DEFAULT:
    "The state store a Preview would use is not the preview account's default store; a Preview never uses the store service.yaml names for production.",
  STATE_UNREADABLE: "The stage's state could not be read, so nothing is guessed.",
  STAGE_OWNED_ELSEWHERE:
    "The stage exists but is not recorded as this pull request's (another repository, or made by hand).",
  PREVIEW_URL_INVALID:
    "The stage's url output is not https://<worker>.<subdomain>.workers.dev for this stage's Worker.",
  PLAN_TOUCHES_OTHER_NAMES:
    "The plan adopts something, or touches a name that does not carry this stage as a whole segment.",
  NOT_EMPTY_AFTER_DESTROY: "The stage still has state after it was destroyed.",
});

/** Thrown by every guard. `code` is a key of {@link REFUSALS}; `message` is one plain sentence. */
export class PreviewGuardError extends Error {
  constructor(code, detail = "") {
    super(detail === "" ? REFUSALS[code] : `${REFUSALS[code]} ${detail}`);
    this.name = "PreviewGuardError";
    this.code = code;
  }
}

const refuse = (code, detail) => new PreviewGuardError(code, detail);

/** `github:<repository id>#<n>` or `gitlab:<project id>!<iid>`. */
export function ownerMarker(forge, repositoryId, n) {
  if (forge !== "github" && forge !== "gitlab") throw refuse("WRONG_TRIGGER");
  if (!Number.isSafeInteger(repositoryId) || repositoryId < 1) throw refuse("FORK");
  try {
    previewStageName(n);
  } catch {
    throw refuse("EVENT_NUMBER_INVALID");
  }
  return forge === "github" ? `github:${repositoryId}#${n}` : `gitlab:${repositoryId}!${n}`;
}

/** What a stage's recorded owner looks like. No flags, and no `m`, so `$` cannot match before a newline. */
export const OWNER_MARKER_PATTERN =
  /^(?:github:[1-9][0-9]*#[1-9][0-9]{0,8}|gitlab:[1-9][0-9]*![1-9][0-9]{0,8})$/;

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const GITLAB_NUMBER = /^[1-9][0-9]*$/;
const GITLAB_IID = /^[1-9][0-9]{0,8}$/;
const SHA = /^[0-9a-f]{40}$/;

/**
 * The pull request context, read only from the forge's own payload and variables. It never reads a
 * branch name, ref name, title or description.
 */
export function readPullRequestContext(forge, { env, event } = { env: {} }) {
  if (forge === "gitlab") return readGitLabContext(env);
  if (forge !== "github") throw refuse("WRONG_TRIGGER");
  if (env.GITHUB_EVENT_NAME !== "pull_request") {
    throw refuse("WRONG_TRIGGER", `The event is ${JSON.stringify(String(env.GITHUB_EVENT_NAME))}.`);
  }
  const pullRequest = isObject(event) ? event.pull_request : undefined;
  if (!isObject(pullRequest))
    throw refuse("EVENT_NUMBER_INVALID", "The event has no pull_request.");
  const number = pullRequest.number;
  let stage;
  try {
    stage = previewStageName(number);
  } catch {
    throw refuse("EVENT_NUMBER_INVALID");
  }
  // A fork is told by repository ids, not by the `fork` flag: a repository that is itself a fork of
  // the kit has fork: true on its own branches.
  const repositoryId = isObject(event.repository) ? event.repository.id : undefined;
  const headId = isObject(pullRequest.head?.repo) ? pullRequest.head.repo.id : undefined;
  const baseId = isObject(pullRequest.base?.repo) ? pullRequest.base.repo.id : undefined;
  if (
    !Number.isSafeInteger(repositoryId) ||
    headId !== repositoryId ||
    baseId !== repositoryId ||
    (env.GITHUB_REPOSITORY_ID !== undefined && env.GITHUB_REPOSITORY_ID !== String(repositoryId))
  ) {
    throw refuse("FORK");
  }
  const action = event.action === "closed" ? "teardown" : actionOf(event.action);
  const sha = pullRequest.head?.sha;
  return {
    forge,
    number,
    stage,
    owner: ownerMarker("github", repositoryId, number),
    action,
    headSha: typeof sha === "string" && SHA.test(sha) ? sha : "",
  };
}

function actionOf(action) {
  if (action === "opened" || action === "synchronize" || action === "reopened") return "deploy";
  throw refuse("WRONG_ACTION", `The pull request action is ${JSON.stringify(String(action))}.`);
}

function readGitLabContext(env) {
  if (env.CI_PIPELINE_SOURCE !== "merge_request_event") throw refuse("WRONG_TRIGGER");
  const iid = env.CI_MERGE_REQUEST_IID;
  if (typeof iid !== "string" || !GITLAB_IID.test(iid)) throw refuse("EVENT_NUMBER_INVALID");
  const number = Number(iid);
  const project = env.CI_PROJECT_ID;
  const source = env.CI_MERGE_REQUEST_SOURCE_PROJECT_ID;
  if (
    typeof project !== "string" ||
    !GITLAB_NUMBER.test(project) ||
    typeof source !== "string" ||
    source !== project
  ) {
    throw refuse("FORK");
  }
  const sha = env.CI_COMMIT_SHA;
  return {
    forge: "gitlab",
    number,
    stage: previewStageName(number),
    owner: ownerMarker("gitlab", Number(project), number),
    action: env.CI_ENVIRONMENT_ACTION === "stop" ? "teardown" : "deploy",
    headSha: typeof sha === "string" && SHA.test(sha) ? sha : "",
  };
}

/** Throws NOT_IN_CI unless the job is a CI job (CI=true and a forge's own variable) or a dry run. */
export function assertInCi({ env, dryRun }) {
  if (dryRun) return;
  if (env.CI !== "true" || (env.GITHUB_ACTIONS !== "true" && env.GITLAB_CI !== "true")) {
    throw refuse("NOT_IN_CI");
  }
}

const ACCOUNT_ID = /^[0-9a-f]{32}$/;
const ACCESS_AUD = /^[0-9a-f]{64}$/;
const TEAM_DOMAIN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const CLIENT_ID = /^[A-Za-z0-9._-]{1,128}$/;
const WORKERS_DEV_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
/** Variables whose presence in the job's environment would steer Cloudflare or Alchemy elsewhere. */
const STEERING_VARIABLES = [
  "CLOUDFLARE_API_KEY",
  "CLOUDFLARE_EMAIL",
  "CLOUDFLARE_ACCOUNT_EMAIL",
  "ALCHEMY_PROFILE",
  "ALCHEMY_STAGE",
];
/** Names kept out of the Alchemy child's environment: the token travels only as CLOUDFLARE_API_TOKEN. */
const NOT_FOR_THE_CHILD = ["PREVIEW_CLOUDFLARE_API_TOKEN", "PREVIEW_VERIFIER_CLIENT_SECRET"];

/** The one state store a Preview uses: the preview account's default, with no domain. */
export const PREVIEW_STATE_STORE = Object.freeze({
  backend: "cloudflare",
  workerName: "alchemy-state-store",
});

/** Days before the token's expiry when every run starts to warn. */
export const TOKEN_WARNING_DAYS = 14;

/**
 * Runs the guards as far as `phase`: `precheck` (no network: stage, account, environment, token
 * present, sign-in values), `token` (Cloudflare's answers about the token), `store` (the state
 * store), `state` (the stage's state and its owner). Each phase includes the ones before it, and a
 * field a phase needs that was not gathered is a refusal, never a pass. Returns `{ tokenExpires }`.
 */
export function checkPreviewInputs(input, phase = "state") {
  const phases = ["precheck", "token", "store", "state"];
  const upTo = phases.indexOf(phase);
  if (upTo < 0) throw new Error(`unknown guard phase ${String(phase)}`);
  const { context, variables = {}, ambientEnv = {} } = input;

  // Stage.
  if (!isPreviewStage(input.stage)) throw refuse("STAGE_NOT_PREVIEW");
  let expected;
  try {
    expected = previewStageName(context?.number);
  } catch {
    throw refuse("EVENT_NUMBER_INVALID");
  }
  if (input.stage !== expected) throw refuse("STAGE_NUMBER_MISMATCH");
  if (typeof input.stackId !== "string" || input.stackId === "")
    throw refuse("WORKER_NAME_TOO_LONG");
  try {
    previewWorkerName(input.stackId, input.stage);
  } catch {
    throw refuse("WORKER_NAME_TOO_LONG");
  }

  // Account.
  const account = variables.previewAccountId;
  if (typeof account !== "string" || account.trim() === "") throw refuse("ACCOUNT_VARIABLE_EMPTY");
  if (!ACCOUNT_ID.test(account)) throw refuse("ACCOUNT_VARIABLE_INVALID");
  const production = variables.productionAccountId;
  if (typeof production === "string" && production.trim() !== "" && production.trim() === account) {
    throw refuse("ACCOUNT_IS_PRODUCTION");
  }
  const ambientAccount = ambientEnv.CLOUDFLARE_ACCOUNT_ID;
  if (ambientAccount !== undefined && ambientAccount !== account) throw refuse("ACCOUNT_STEERED");
  for (const name of STEERING_VARIABLES) {
    if (ambientEnv[name] !== undefined) throw refuse("ACCOUNT_STEERED", `${name} is set.`);
  }

  // Token and sign-in values.
  if (typeof input.token !== "string" || input.token === "") throw refuse("TOKEN_MISSING");
  const { accessAud, accessTeamDomain, verifierClientId } = variables;
  for (const [value, pattern] of [
    [accessAud, ACCESS_AUD],
    [accessTeamDomain, TEAM_DOMAIN],
    [verifierClientId, CLIENT_ID],
  ]) {
    if (value === undefined || value === "") continue;
    if (typeof value !== "string" || !pattern.test(value)) throw refuse("ACCESS_VALUE_INVALID");
  }
  if (input.stateBackend === "local") throw refuse("STATE_BACKEND_LOCAL");
  if (input.stateBackend !== "cloudflare")
    throw refuse("STATE_BACKEND_LOCAL", "The backend is unknown.");
  // The store the run will use must be the default one, never a production workerName or domain.
  const store = input.stateStore;
  if (
    !isObject(store) ||
    store.backend !== "cloudflare" ||
    store.workerName !== PREVIEW_STATE_STORE.workerName ||
    (store.domain !== undefined && store.domain !== "")
  ) {
    throw refuse("STATE_STORE_NOT_PREVIEW_DEFAULT");
  }
  if (upTo < 1) return { tokenExpires: "" };

  // What Cloudflare says about the token.
  const tokenExpires = checkToken(input, account);
  if (upTo < 2) return { tokenExpires };

  // The state store.
  if (input.store !== "current") throw refuse("STATE_STORE_NOT_CURRENT");
  if (upTo < 3) return { tokenExpires };

  // The stage's state and who owns it.
  checkStageState(input.stageState, context);
  return { tokenExpires };
}

function checkToken(input, account) {
  const { tokenCheck } = input;
  const verify = tokenCheck?.verify;
  const accounts = tokenCheck?.accounts;
  if (!isObject(verify) || !isObject(accounts)) throw refuse("CLOUDFLARE_UNREADABLE");
  if (verify.httpStatus === 401 || verify.httpStatus === 403) throw refuse("TOKEN_NOT_ACTIVE");
  if (verify.httpStatus === 400 || verify.httpStatus === 404)
    throw refuse("TOKEN_ACCOUNT_MISMATCH");
  if (verify.httpStatus !== 200 || verify.success !== true) throw refuse("CLOUDFLARE_UNREADABLE");
  if (verify.status !== "active") throw refuse("TOKEN_NOT_ACTIVE");
  let tokenExpires = "";
  if (verify.expiresOn !== undefined && verify.expiresOn !== null) {
    const expires = typeof verify.expiresOn === "string" ? new Date(verify.expiresOn) : undefined;
    if (expires === undefined || Number.isNaN(expires.getTime()))
      throw refuse("CLOUDFLARE_UNREADABLE");
    if (!(input.now instanceof Date) || Number.isNaN(input.now.getTime())) {
      throw refuse("CLOUDFLARE_UNREADABLE");
    }
    const left = expires.getTime() - input.now.getTime();
    if (left <= 0) throw refuse("TOKEN_NOT_ACTIVE", "It has expired.");
    if (left <= TOKEN_WARNING_DAYS * 86_400_000) tokenExpires = expires.toISOString().slice(0, 10);
  }
  if (accounts.httpStatus !== 200 || accounts.success !== true || !Array.isArray(accounts.ids)) {
    throw refuse("CLOUDFLARE_UNREADABLE");
  }
  if (accounts.ids.length !== 1 || accounts.ids[0] !== account)
    throw refuse("TOKEN_ACCOUNT_MISMATCH");
  return tokenExpires;
}

function checkStageState(stageState, context) {
  if (!isObject(stageState)) throw refuse("STATE_UNREADABLE");
  if (stageState.unreadable === true) throw refuse("STATE_UNREADABLE");
  if (stageState.exists === false) return;
  if (stageState.exists !== true) throw refuse("STATE_UNREADABLE");
  const outputs = stageState.outputs;
  // A stage with state and no outputs at all is a deploy that stopped half way: it is this pull
  // request's, because only this stack, this stage name and this account select it.
  if (outputs === undefined || outputs === null) return;
  if (!isObject(outputs)) throw refuse("STATE_UNREADABLE");
  if (Object.keys(outputs).length === 0) return;
  const owner = outputs.previewOwner;
  if (typeof owner !== "string" || !OWNER_MARKER_PATTERN.test(owner) || owner !== context.owner) {
    throw refuse("STAGE_OWNED_ELSEWHERE");
  }
}

/** The environment of every process the script starts. The token appears only as CLOUDFLARE_API_TOKEN. */
export function buildChildEnv(input) {
  const kept = Object.fromEntries(
    Object.entries(input.ambientEnv).filter(
      ([name, value]) =>
        value !== undefined &&
        !name.startsWith("CLOUDFLARE_") &&
        !name.startsWith("ALCHEMY_") &&
        !name.startsWith("BASELINE_CHECK_") &&
        !NOT_FOR_THE_CHILD.includes(name),
    ),
  );
  const { variables } = input;
  return {
    ...kept,
    CI: "true",
    CLOUDFLARE_API_TOKEN: input.token,
    CLOUDFLARE_ACCOUNT_ID: variables.previewAccountId,
    KIT_PREVIEW_OWNER: input.context.owner,
    PREVIEW_ACCESS_TEAM_DOMAIN: variables.accessTeamDomain ?? "",
    PREVIEW_ACCESS_AUD: variables.accessAud ?? "",
    PREVIEW_VERIFIER_CLIENT_ID: variables.verifierClientId ?? "",
  };
}

/** The deploy guard. Throws PreviewGuardError, else returns what to run. */
export function guardDeploy(input) {
  if (input.context?.action !== "deploy") throw refuse("WRONG_ACTION");
  const { tokenExpires } = checkPreviewInputs(input, "state");
  return { stage: input.stage, childEnv: buildChildEnv(input), tokenExpires };
}

/** The teardown guard. Throws PreviewGuardError, else returns what to run. */
export function guardTeardown(input) {
  if (input.context?.action !== "teardown") throw refuse("WRONG_ACTION");
  const { tokenExpires } = checkPreviewInputs(input, "state");
  if (input.stageState.exists === false) {
    return {
      action: "nothing",
      reason: "No state for this stage; nothing was deployed.",
      tokenExpires,
    };
  }
  return {
    action: "destroy",
    stage: input.stage,
    childEnv: buildChildEnv(input),
    tokenExpires,
  };
}

/**
 * The URL a Preview answers on: exactly `https://<worker>.<label>.workers.dev` for this stage's
 * Worker, with an optional trailing slash. Returns it without the slash, or throws PREVIEW_URL_INVALID.
 */
export function validatePreviewUrl(url, { stackId, stage }) {
  let name;
  try {
    name = previewWorkerName(stackId, stage);
  } catch {
    throw refuse("WORKER_NAME_TOO_LONG");
  }
  if (typeof url !== "string" || url.length > 200 || !isPreviewStage(stage)) {
    throw refuse("PREVIEW_URL_INVALID");
  }
  const pattern = new RegExp(
    `^https://${escapeRegExp(name)}\\.${WORKERS_DEV_LABEL}\\.workers\\.dev/?$`,
  );
  if (!pattern.test(url)) throw refuse("PREVIEW_URL_INVALID");
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The resource types a Preview may plan: only per-stage resources. The plan document lists the
 * stack's top-level resources (plan-code.mjs reads `native.resources`); a Worker's assets, versions
 * and bindings are part of the Worker's own row, not rows of their own. The strings are the types
 * Alchemy 2.0.0-beta.85 reports for what the kit's stack declares (`alchemy.run.ts`: the Worker and
 * its D1 database; `infra/app.ts`: whatever the app adds) and for the other per-stage storage and
 * queues. Anything else, an account singleton (Workers Subdomain, AccountSetting), DNS, a route, a
 * custom domain, Access, a token, or a type nobody listed, is refused by name.
 */
export const PREVIEW_PLAN_TYPES = Object.freeze([
  "Cloudflare.Worker",
  "Cloudflare.D1Database",
  "Cloudflare.R2.Bucket",
  "Cloudflare.KV.Namespace",
  "Cloudflare.Queues.Queue",
  "Cloudflare.Queues.Consumer",
]);

/**
 * The props that carry a physical name or point at another named resource. A KV namespace's name is
 * its `title`; a queue consumer points at its Worker by `scriptName`.
 */
export const PREVIEW_NAME_PROPS = Object.freeze([
  "name",
  "title",
  "scriptName",
  "workerName",
  "databaseName",
  "bucketName",
  "workflowName",
  "queueName",
  "deadLetterQueue",
]);

/**
 * Props a Preview may not set, by type: each reaches beyond the stage's own resources. A D1
 * `clone` copies another database; an R2 bucket's `domains` attach custom domains; a Worker's
 * `domain` and `routes` attach a custom domain or zone routes. The kit's own Preview stack sets none
 * of them (alchemy.run.ts gives the Worker a `domain` in production only; tooling/kit/pr-preview-
 * workflow.test.mjs and review-15b-probes.test.mjs check it).
 */
export const PREVIEW_FORBIDDEN_PROPS = Object.freeze({
  "Cloudflare.D1Database": Object.freeze(["clone"]),
  "Cloudflare.R2.Bucket": Object.freeze(["domains"]),
  "Cloudflare.Worker": Object.freeze(["domain", "routes"]),
});

/** A prop that is really set: not absent, null, `undefined`, or an empty list. */
function isSetProp(value) {
  if (value === undefined || value === null) return false;
  if (Array.isArray(value)) return value.length > 0;
  if (isObject(value) && Object.keys(value).length === 1 && value.$undefined === true) return false;
  return true;
}

// plan-code emits several single-key markers. Only an Output expression becomes $afterApply.
function isAfterApply(value) {
  return (
    isObject(value) &&
    Object.keys(value).length === 1 &&
    Object.hasOwn(value, "$afterApply") &&
    value.$afterApply === true
  );
}

// Alchemy's create can resume from prior state. An update or replacement has both sides.
// A no-op, deletion or orphan can have just the prior consumer.
function consumerProblem(row, resolvedId) {
  const current = ["create", "update", "replace"].includes(row.action);
  const prior = ["update", "replace", "noop", "delete", "orphaned"].includes(row.action);
  if (
    (!current && !prior) ||
    ((current || row.props !== undefined) && !isObject(row.props)) ||
    ((prior || row.prior != null) && !isObject(row.prior?.props))
  ) {
    return `${printable(row.fqn)} has a queue consumer change the Preview cannot read.`;
  }
  for (const props of [row.props, row.prior?.props]) {
    if (props === undefined) continue;
    const stored = typeof props.queueId === "string" && props.queueId === resolvedId;
    if (!Object.hasOwn(props, "queueId") || (!stored && !isAfterApply(props.queueId))) {
      return `${printable(row.fqn)} needs the queueId output of the queue this stack declares.`;
    }
    if (!Object.hasOwn(props, "scriptName")) {
      return `${printable(row.fqn)} needs the consumer Worker's scriptName.`;
    }
  }
  return "";
}

/**
 * A Preview plans only the types in {@link PREVIEW_PLAN_TYPES}, and every name prop of such a row
 * carries the stage as a whole segment between `-` delimiters (record 0003, section 5). A row of an
 * allowed type with no name prop at all is refused, because Alchemy's default physical name can lose
 * the stage: it is `<stack>-<id>-<stage>-<hash><suffix>` and, past the type's length limit (Worker 54,
 * R2 bucket and queue 63, D1 and KV 64), the prefix is cut from the right, taking the stage first
 * (alchemy/src/PhysicalName.ts:68,77-91; the limits are at @alchemy.run/cloudflare Workers/WorkerName.ts:10,
 * R2/Bucket.ts:718, Queues/Queue.ts:478; D1/Database.ts:684 and KV/Namespace.ts:281 use the 64 default). `rows` are the plan document's resources.
 * The plan step supplies resolvedQueueIds only for edges verified against the native plan and state.
 * A document on its own never proves a fixed id. A plan the function cannot
 * read is a problem, not a pass.
 */
export function planNamesProblem(rows, stage, resolvedQueueIds = new Map()) {
  if (!isPreviewStage(stage)) return "The stage is not pr-<number>.";
  if (!Array.isArray(rows)) return "The plan is not a list of resources the guard can read.";
  const segment = new RegExp(`(^|-)${escapeRegExp(stage)}(-|$)`);
  for (const row of rows) {
    if (!isObject(row) || typeof row.fqn !== "string" || typeof row.action !== "string") {
      return "The plan has a row the guard cannot read.";
    }
    if (row.action === "adopted" || row.deferredAdoption === true) {
      return `${printable(row.fqn)} would be adopted; a Preview adopts nothing.`;
    }
    if (typeof row.type !== "string" || !PREVIEW_PLAN_TYPES.includes(row.type)) {
      return `${printable(row.fqn)} is a ${printable(row.type)}, which a Preview does not plan.`;
    }
    if (row.type === "Cloudflare.Queues.Consumer") {
      const problem = consumerProblem(row, resolvedQueueIds.get(row.fqn));
      if (problem !== "") return problem;
    }
    let named = false;
    for (const props of [row.props, row.prior?.props]) {
      if (!isObject(props)) continue;
      for (const key of PREVIEW_FORBIDDEN_PROPS[row.type] ?? []) {
        if (isSetProp(props[key])) {
          return `${printable(row.fqn)} sets ${key}, which a Preview may not: it reaches beyond this stage's own resources.`;
        }
      }
      for (const key of PREVIEW_NAME_PROPS) {
        if (!(key in props)) continue;
        named = true;
        const name = props[key];
        if (isAfterApply(name)) continue;
        if (typeof name !== "string") {
          return `${printable(row.fqn)} needs a stage name or an Alchemy output for ${key}.`;
        }
        if (!segment.test(name)) {
          return `${printable(row.fqn)} has ${key} ${printable(name)}, which does not carry ${stage} as a whole segment.`;
        }
      }
    }
    if (!named) {
      return `${printable(row.fqn)} has no name, and Alchemy's default name is cut from the right when it is long and can lose ${stage}; give it name: context.name("<base>") in infra/app.ts (title for a KV namespace).`;
    }
  }
  return "";
}

/**
 * What the loaded stack file says about the state store it chose (`stackSettings.chosenStateStore`
 * in alchemy.run.ts). A Preview takes only the preview account's default store: the Cloudflare
 * backend, with no `workerName` (Alchemy's default is the store's name) or the default's, and no
 * `domain`. Returns "" when it is, else one sentence. A stack that reports nothing is a problem.
 */
export function chosenStoreProblem(chosen) {
  if (!isObject(chosen)) {
    return "The stack file does not report the state store it chose (stackSettings.chosenStateStore).";
  }
  if (chosen.backend !== "cloudflare") {
    return `The stack chose the ${printable(chosen.backend)} state backend, not the preview account's store.`;
  }
  const worker = chosen.workerName;
  if (worker !== undefined && worker !== "" && worker !== PREVIEW_STATE_STORE.workerName) {
    return `The stack chose the state store Worker ${printable(worker)}, not the default ${printable(PREVIEW_STATE_STORE.workerName)}.`;
  }
  if (chosen.domain !== undefined && chosen.domain !== "") {
    return `The stack chose a state store domain ${printable(chosen.domain)}; the default store has none.`;
  }
  return "";
}

/** A value as one safe printable token. */
function printable(value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  let out = "";
  for (const symbol of String(text).slice(0, 120)) {
    const code = symbol.codePointAt(0);
    out += code >= 0x20 && code <= 0x7e ? symbol : `\\u{${code.toString(16)}}`;
  }
  return `"${out}"`;
}
