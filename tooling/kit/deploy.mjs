// The kit's one deploy path (docs/first-deploy.md, docs/state.md).
//
//   vp run deploy            plan, ask for a typed yes, apply, upload the Worker, print the URL
//   vp run infra:plan        read-only: shows what a deploy would change
//   vp run state:export      writes a dated JSON export of this stack's state to the retained bucket
//
// The state store and the export bucket are made by `vp run state:bootstrap` (state-bootstrap.mjs),
// never here. Every Alchemy command this file starts is built by `alchemyInvocation`
// (state-store.mjs), which sets CI=true so Alchemy refuses to create or upgrade a store, and this
// file stops first unless `state:check`'s read says the store is current.
//
// Credentials: CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID from the environment, else from the
// ignored `.env` at the repository root. Both Alchemy and `cf` read them; they are passed to child
// processes in the environment only, never printed and never put on a command line.
//
// It never runs unattended: every change waits for "yes" typed at a terminal, and there is no flag
// that skips the question.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
  alchemyInvocation,
  checkReport,
  checkStateStore,
  confirmStoreCurrent,
  exportBucketName,
  makeReader,
  readExpectedStoreVersion,
} from "./state-store.mjs";
import {
  STAGE,
  deploymentRecordFrom,
  ensureOneTimePin,
  findLoginMethod,
  listAllPages,
  warpBypassProblem,
  warpSignInNote,
  exportKey,
  parseCapturedJson,
  stateReadOutcome,
  parseDotEnv,
  readManifest,
  resolveCredentials,
  teamDomainFrom,
  withAccessSetting,
  workerTagFrom,
  appUrl,
} from "./deploy-steps.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const serviceYamlPath = `${root}service.yaml`;
const recordPath = `${root}apps/web/deployment.json`;
const API = "https://api.cloudflare.com/client/v4";

const [mode = "deploy", ...rest] = process.argv.slice(2);
const stageFlag =
  rest.length === 0 || (rest.length === 2 && rest[0] === "--stage" && rest[1] === STAGE);
if (!["deploy", "plan", "state-export"].includes(mode) || !stageFlag) {
  // There is deliberately no flag that answers "yes" for the person.
  console.error(`usage: node tooling/kit/deploy.mjs [deploy|plan|state-export] [--stage ${STAGE}]`);
  process.exit(2);
}

function stop(message) {
  console.error(`\nSTOP: ${message}`);
  process.exit(1);
}

function step(text) {
  console.log(`\n== ${text}`);
}

// --- credentials -----------------------------------------------------------------------------
const dotEnvPath = `${root}.env`;
const dotEnv = existsSync(dotEnvPath) ? parseDotEnv(readFileSync(dotEnvPath, "utf8")) : {};
const credentials = resolveCredentials(process.env, dotEnv);
if (credentials.problems.length > 0) {
  stop(
    `${credentials.problems.join("; ")}.\nPut both in .env at the repository root (copy .env.example) or in the environment. docs/first-deploy.md lists the token's permissions.`,
  );
}
const accountId = credentials.values.CLOUDFLARE_ACCOUNT_ID;
/** The environment every child process gets: the caller's, plus the two credentials. */
const childEnvironment = { ...process.env, ...credentials.values };

async function cloudflare(path, init = {}) {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${credentials.values.CLOUDFLARE_API_TOKEN}`,
      ...init.headers,
    },
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, ok: response.ok && body.success !== false, body };
}

// --- terminal ----------------------------------------------------------------------------------
const interactive = process.stdin.isTTY === true && process.stdout.isTTY === true;
async function ask(question) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return (await prompt.question(question)).trim();
  } finally {
    prompt.close();
  }
}
async function confirm(question) {
  if (!interactive)
    stop("this step needs a person at a terminal to type yes; it never runs unattended.");
  return (await ask(`\n${question}\nType yes to go ahead, anything else to stop: `)) === "yes";
}

/** Runs a child process with the credentials in its environment and the terminal attached. */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    env: { ...childEnvironment, ...options.env },
    stdio: options.capture ? ["inherit", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    if (options.allowFailure) return undefined;
    stop(`\`${[command, ...args].join(" ")}\` failed (exit ${result.status ?? "signal"}).`);
  }
  return result.stdout;
}
/**
 * A token that this process just read the state store as current, for the stage it deploys. Every
 * `alchemy deploy --yes` needs one (it lasts ten minutes, so each apply asks for its own, after
 * the person's yes).
 */
const freshStoreToken = () =>
  confirmStoreCurrent({
    reader: makeReader({ token: credentials.values.CLOUDFLARE_API_TOKEN }),
    accountId,
    stateStore,
    expectedVersion: readExpectedStoreVersion(),
  });
/**
 * Runs one Alchemy command, built by `alchemyInvocation` so its environment carries CI=true. The
 * `bootstrap` kind is not reachable from here: state-bootstrap.mjs owns it.
 */
const alchemy = (kind, options = {}) => {
  const invocation = alchemyInvocation(kind, {
    env: { ...childEnvironment, ...options.env },
    args: options.args,
    stateStore,
    storeChecked: options.storeChecked,
    statePath: options.statePath,
    recursive: options.recursive,
    logLevel: options.logLevel,
  });
  return run(invocation.command, invocation.args, { ...options, env: invocation.env });
};

// --- what the account holds ------------------------------------------------------------------
async function readAccount(workerName) {
  const scripts = await cloudflare(`/accounts/${accountId}/workers/scripts`);
  if (scripts.status === 401 || scripts.status === 403) {
    stop(
      "Cloudflare refused the token (401/403). Check it has the permissions in docs/first-deploy.md and belongs to this account.",
    );
  }
  if (!scripts.ok) stop(`could not list Workers (HTTP ${scripts.status}).`);
  const list = Array.isArray(scripts.body.result) ? scripts.body.result : [];
  const subdomain = await cloudflare(`/accounts/${accountId}/workers/subdomain`);
  return {
    workerTag: workerTagFrom(list, workerName),
    subdomain: subdomain.ok ? subdomain.body.result?.subdomain : undefined,
  };
}

// --- export ----------------------------------------------------------------------------------
async function exportState(stack) {
  const invocation = alchemyInvocation("read", {
    env: childEnvironment,
    stateStore,
    statePath: `${stack}/${STAGE}`,
    recursive: true,
    logLevel: "error",
  });
  const read = spawnSync(invocation.command, invocation.args, {
    cwd: root,
    env: invocation.env,
    stdio: ["inherit", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const outcome = stateReadOutcome(read);
  if (outcome.problem) {
    // Alchemy's own message, which names the cause; it holds no state values.
    if (read.stderr) console.error(read.stderr.trim());
    stop(`${outcome.problem}; nothing was deployed.`);
  }
  if (outcome.empty) {
    console.log("No state for this stack yet (first deploy): nothing to export.");
    return "none";
  }
  const state = outcome.state;
  // Only the JSON goes to the bucket, never a log line around it.
  const raw = JSON.stringify(state, null, 2);
  // The account's retained bucket (docs/state.md), made by `vp run state:bootstrap`; not part of
  // this stack, so a destroy of it cannot remove the exports.
  const bucket = exportBucketName(stateStore.workerName);
  const exists = await cloudflare(`/accounts/${accountId}/r2/buckets/${bucket}`);
  if (!exists.ok) {
    stop(
      `the export bucket ${bucket} is not in this account (HTTP ${exists.status}); run \`vp run state:bootstrap\` first. Nothing was deployed.`,
    );
  }
  const key = exportKey(stack);
  // The export holds the stack's state as stored (decrypted). It goes from memory to the private
  // bucket and is never written to disk or printed.
  // The key has slashes; the API takes it encoded, as the cf CLI sends it.
  const put = await cloudflare(
    `/accounts/${accountId}/r2/buckets/${bucket}/objects/${encodeURIComponent(key)}`,
    {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: raw,
    },
  );
  if (!put.ok)
    stop(
      `the state export could not be written to ${bucket} (HTTP ${put.status}); nothing was deployed.`,
    );
  console.log(`State exported to r2://${bucket}/${key}`);
  return key;
}

// --- service.yaml gaps the deploy can fill ---------------------------------------------------
async function fillSignInSettings(manifest) {
  let text = readFileSync(serviceYamlPath, "utf8");
  let changed = false;
  if (manifest.teamDomain === "") {
    const organisation = await cloudflare(`/accounts/${accountId}/access/organizations`);
    const found = organisation.ok
      ? teamDomainFrom(organisation.body.result?.auth_domain)
      : undefined;
    if (!found) {
      stop(
        "service.yaml access.teamDomain is empty and this account has no Zero Trust team yet. Turn on Zero Trust in the dashboard and choose a team name, then run this again.",
      );
    }
    if (
      !(await confirm(
        `Use your Zero Trust team ${found} for sign-in (writes service.yaml access.teamDomain)?`,
      ))
    ) {
      stop("nothing changed.");
    }
    text = withAccessSetting(text, "teamDomain", found);
    changed = true;
  }
  if (manifest.adminEmails.length === 0) {
    if (!interactive) stop("service.yaml access.adminEmails is empty; add your address there.");
    const email = (
      await ask("\nNobody is an admin yet. Your email address (you sign in with it): ")
    ).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      stop("that is not an email address; nothing changed.");
    text = withAccessSetting(text, "adminEmails", [email]);
    changed = true;
  }
  if (changed) {
    writeFileSync(serviceYamlPath, text);
    console.log("Updated service.yaml access. Commit it with deployment.json after the deploy.");
  }
  return readManifest(text);
}

// --- the stack -------------------------------------------------------------------------------
// The id of the login method the Access application allows, passed to the stack (alchemy.run.ts):
// One-time PIN when service.yaml access.loginMethod is empty, else the existing method it names.
let loginMethodId = "missing";

/** One sign-in path or the other, from service.yaml `access.loginMethod`. */
async function resolveLoginMethod(name, { required }) {
  if (name === "") return resolveOneTimePin({ offerToCreate: required });
  return resolveNamedLoginMethod(name, { required });
}

/** Finds the One-time PIN login method; in a deploy, offers to turn it on when it is missing. */
async function resolveOneTimePin({ offerToCreate }) {
  step("Sign-in method: One-time PIN by email");
  const organisation = await cloudflare(`/accounts/${accountId}/access/organizations`);
  if (!organisation.ok) {
    stop(
      `could not read the account's Access settings (HTTP ${organisation.status}). The token needs Access: Organizations, Identity Providers, and Groups: Read.`,
    );
  }
  // The organisation's allow_authenticate_via_warp would let a WARP session from another login
  // method past the one-time PIN; Alchemy's Access application cannot turn it off per app.
  const bypass = warpBypassProblem(organisation.body.result);
  if (bypass) stop(bypass);
  const result = await ensureOneTimePin({
    list: () =>
      listAllPages((page) =>
        cloudflare(`/accounts/${accountId}/access/identity_providers?page=${page}&per_page=50`),
      ),
    create: (body) =>
      cloudflare(`/accounts/${accountId}/access/identity_providers`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    confirm: offerToCreate ? confirm : undefined,
  });
  if (result.problem) stop(result.problem);
  if (result.missing) {
    console.log(
      "This account has no One-time PIN login method yet; `vp run deploy` offers to turn it on.",
    );
    return;
  }
  loginMethodId = result.id;
  console.log(
    result.created
      ? "Turned on the One-time PIN login method."
      : "Found the One-time PIN login method. The app allows only it; other login methods are left as they are.",
  );
}

/**
 * Finds the existing login method named in service.yaml `access.loginMethod`. Read-only: the
 * deploy never creates or changes a login method. A plan reports a problem and carries on; a
 * deploy stops.
 */
async function resolveNamedLoginMethod(name, { required }) {
  step(`Sign-in method: ${name}`);
  const result = await findLoginMethod({
    name,
    list: () =>
      listAllPages((page) =>
        cloudflare(`/accounts/${accountId}/access/identity_providers?page=${page}&per_page=50`),
      ),
  });
  if (result.problem) {
    if (required) stop(result.problem);
    console.log(`Not ready for a deploy: ${result.problem}`);
    return;
  }
  loginMethodId = result.id;
  console.log(
    `Found the login method ${result.name} (${result.type}). The app allows only it; the deploy changes no login method.`,
  );
  const organisation = await cloudflare(`/accounts/${accountId}/access/organizations`);
  const note = organisation.ok ? warpSignInNote(organisation.body.result) : undefined;
  if (note) console.log(note);
}

function planAndApply(workerTag, label) {
  const env = { KIT_WORKER_ID: workerTag ?? "none", KIT_LOGIN_METHOD_ID: loginMethodId };
  step(`Plan: ${label}`);
  alchemy("plan", { env });
  return env;
}

function readOutputs(stack) {
  const raw = alchemy("read", {
    statePath: `${stack}/${STAGE}/output`,
    logLevel: "error",
    capture: true,
  });
  const outputs = parseCapturedJson(raw);
  if (outputs === undefined || outputs === null || typeof outputs !== "object") {
    stop("could not read the stack's outputs after the apply.");
  }
  return outputs;
}

function writeRecord(record) {
  writeFileSync(recordPath, `${JSON.stringify(record, null, 2)}\n`);
  console.log("Wrote apps/web/deployment.json (database ids and the Access audience).");
}

// --- main ------------------------------------------------------------------------------------
let manifest = readManifest(readFileSync(serviceYamlPath, "utf8"));
const stack = manifest.id;
if (typeof stack !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stack)) {
  stop("service.yaml id is not a valid stack name.");
}
const workerName = stack;

step("Checking the account");
const stateStore = manifest.stateStore;
const account = await readAccount(workerName);
// The same read-only check as `vp run state:check`. This script never creates or upgrades the
// store: it stops, and a person runs `vp run state:bootstrap`.
const storeCheck = await checkStateStore({
  reader: makeReader({ token: credentials.values.CLOUDFLARE_API_TOKEN }),
  accountId,
  stateStore,
  expectedVersion: readExpectedStoreVersion(),
});
for (const line of checkReport(storeCheck)) console.log(line);
console.log(`This app's Worker: ${account.workerTag ? "deployed before" : "not deployed yet"}`);
if (storeCheck.store !== "current") {
  stop(
    storeCheck.store === "unknown"
      ? "the state store could not be told apart from a missing one, so nothing was run. Fix what the line above says, or run `vp run state:check`."
      : `the state store is ${storeCheck.store}. A person runs \`vp run state:bootstrap\` to create or upgrade it; \`vp run deploy\` and \`vp run infra:plan\` never do.`,
  );
}
if (storeCheck.bucket === "public") {
  stop(
    `the export bucket ${storeCheck.bucketName} is reachable from the internet and holds decrypted state; turn public access off (docs/state.md) before anything else.`,
  );
}
if (mode !== "plan" && storeCheck.bucket !== "present") {
  stop(
    `the export bucket ${storeCheck.bucketName} is ${storeCheck.bucket}. Run \`vp run state:bootstrap\` first: every deploy exports the state to it before changing anything.`,
  );
}
// An app deployed with a 1.x kit has its own `<id>-infra-state` bucket in the stack's state. The
// stack no longer declares it, so the next apply tries to delete it and stops with BucketNotEmpty
// while it holds exports. Say so now, while nothing has changed.
const legacyBucket = await cloudflare(`/accounts/${accountId}/r2/buckets/${stack}-infra-state`);
if (legacyBucket.ok) {
  console.log(
    `\nWARNING: this account has the 1.x export bucket ${stack}-infra-state. This kit no longer declares it, so the plan will list it for deletion and the apply stops with BucketNotEmpty while it holds objects. Copy its exports to ${storeCheck.bucketName} first (docs/state.md, "An app deployed with a 1.x kit").`,
  );
}
if (mode === "state-export") {
  await exportState(stack);
  process.exit(0);
}
if (!account.subdomain) {
  stop(
    "this account has no workers.dev subdomain yet. Open Workers & Pages in the dashboard once to choose one, then run this again.",
  );
}

if (mode === "plan") {
  await resolveLoginMethod(manifest.loginMethod, { required: false });
  planAndApply(account.workerTag, "what a deploy would change (read-only)");
  console.log("\nCHECK DONE: nothing changed.");
  process.exit(0);
}

// deploy
manifest = await fillSignInSettings(manifest);
await resolveLoginMethod(manifest.loginMethod, { required: true });
step("Exporting the current state before any change");
await exportState(stack);

const firstUpload = account.workerTag === undefined;
const env = planAndApply(
  account.workerTag,
  firstUpload
    ? "first pass: the databases (the Access application follows once the Worker exists)"
    : "the databases and the Access application",
);
if (!(await confirm("Apply this plan to your Cloudflare account?"))) stop("nothing changed.");
alchemy("deploy", { env, storeChecked: await freshStoreToken() });
const outputs = readOutputs(stack);
writeRecord(deploymentRecordFrom(outputs));

step(
  manifest.domain
    ? `Uploading the Worker (attaches ${manifest.domain} as a custom domain)`
    : "Uploading the Worker",
);
run("vp", ["-C", "apps/web", "exec", "cf", "deploy"]);

if (firstUpload) {
  const after = await readAccount(workerName);
  if (!after.workerTag)
    stop(
      "the Worker uploaded but its id is not listed yet; run `vp run deploy` again in a minute.",
    );
  const second = planAndApply(
    after.workerTag,
    "second pass: the Access application in front of the Worker",
  );
  if (
    !(await confirm(
      manifest.loginMethod === ""
        ? "Create the Access application now (sign-in by a one-time PIN emailed to a listed address)? Until then the app refuses every request (503)."
        : `Create the Access application now (sign-in through ${manifest.loginMethod} for the listed addresses)? Until then the app refuses every request (503).`,
    ))
  ) {
    stop(
      "the app is deployed but closed (no Access application). Run `vp run deploy` again to finish.",
    );
  }
  alchemy("deploy", { env: second, storeChecked: await freshStoreToken() });
  const secondOutputs = readOutputs(stack);
  writeRecord(deploymentRecordFrom(secondOutputs));
  step("Uploading the Worker with the Access audience");
  run("vp", ["-C", "apps/web", "exec", "cf", "deploy"]);
}

const url = appUrl(workerName, account.subdomain, manifest.domain);
console.log(`\nDONE: ${url}`);
console.log(
  `Sign in with ${manifest.adminEmails.join(", ")}. Commit service.yaml and apps/web/deployment.json so the next deploy (and any CI build) uses the same resources.`,
);
