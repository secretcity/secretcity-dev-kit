// The kit's one deploy path (docs/first-deploy.md, docs/state.md).
//
//   vp run deploy            plan, ask for a typed yes, apply, upload the Worker, print the URL
//   vp run infra:plan        read-only: shows what a deploy would change; never creates the store
//   vp run state:bootstrap   creates Alchemy's state store in the account, after a typed yes
//   vp run state:export      writes a dated JSON export of this stack's state to its R2 bucket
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
if (!["deploy", "plan", "state-export", "state-bootstrap"].includes(mode) || !stageFlag) {
  // There is deliberately no flag that answers "yes" for the person.
  console.error(
    `usage: node tooling/kit/deploy.mjs [deploy|plan|state-export|state-bootstrap] [--stage ${STAGE}]`,
  );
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
const alchemy = (args, options) => run("vp", ["exec", "alchemy", ...args], options);

// --- what the account holds ------------------------------------------------------------------
async function readAccount(workerName, stateStoreWorker) {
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
    hasStateStore: list.some((script) => script?.id === stateStoreWorker),
    workerTag: workerTagFrom(list, workerName),
    subdomain: subdomain.ok ? subdomain.body.result?.subdomain : undefined,
  };
}

// --- state store and export ------------------------------------------------------------------
async function bootstrapStateStore({ workerName, domain }) {
  console.log(
    `This account has no Alchemy state store named ${workerName} yet. Alchemy keeps what it created in a small Worker of that name, with a Durable Object and two values in Secrets Store (an access token and an encryption key).${domain ? ` It is served on https://${domain}, attached to the Worker as a custom domain.` : " It is created once per account."} docs/state.md explains it.`,
  );
  if (!(await confirm(`Create the state store ${workerName} in this account now?`)))
    stop("nothing changed.");
  // Bootstraps the store alchemy.run.ts configures, which reads the same service.yaml setting.
  alchemy(["state", "bootstrap"], { env: { KIT_WORKER_ID: "none" } });
}

async function exportState(stack) {
  const read = spawnSync(
    "vp",
    [
      "exec",
      "alchemy",
      "state",
      "read",
      `${stack}/${STAGE}`,
      "--recursive",
      "--log-level",
      "error",
    ],
    {
      cwd: root,
      env: childEnvironment,
      stdio: ["inherit", "pipe", "pipe"],
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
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
  const bucket = `${stack}-infra-state`;
  const exists = await cloudflare(`/accounts/${accountId}/r2/buckets/${bucket}`);
  if (!exists.ok) {
    console.log(`The export bucket ${bucket} does not exist yet; this deploy creates it.`);
    return "no-bucket";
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
  alchemy(["plan", "--stage", STAGE], { env });
  return env;
}

function readOutputs(stack) {
  const raw = alchemy(["state", "read", `${stack}/${STAGE}/output`, "--log-level", "error"], {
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
const localState = stateStore.backend === "local";
const account = await readAccount(workerName, stateStore.workerName);
console.log(
  localState
    ? "State: kept on this machine in .alchemy/state (service.yaml alchemy.stateStore); exported to R2 on every deploy."
    : `State store ${stateStore.workerName}${stateStore.domain ? ` on ${stateStore.domain}` : ""}: ${account.hasStateStore ? "present" : "not created yet"}`,
);
console.log(`This app's Worker: ${account.workerTag ? "deployed before" : "not deployed yet"}`);

if (mode === "state-bootstrap") {
  if (localState) console.log("State is kept on this machine: there is no store to create.");
  else if (account.hasStateStore) console.log("The state store already exists: nothing to do.");
  else await bootstrapStateStore(stateStore);
  process.exit(0);
}
if (!localState && !account.hasStateStore) {
  if (mode === "deploy") await bootstrapStateStore(stateStore);
  else
    stop(
      `this account has no Alchemy state store named ${stateStore.workerName} yet. \`vp run deploy\` (or \`vp run state:bootstrap\`) creates it; a plan never does.`,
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
    ? "first pass: the databases and the export bucket (the Access application follows once the Worker exists)"
    : "the databases, the export bucket and the Access application",
);
if (!(await confirm("Apply this plan to your Cloudflare account?"))) stop("nothing changed.");
alchemy(["deploy", "--stage", STAGE, "--yes"], { env });
const outputs = readOutputs(stack);
writeRecord(deploymentRecordFrom(outputs));

step(
  manifest.domain
    ? `Uploading the Worker (attaches ${manifest.domain} as a custom domain)`
    : "Uploading the Worker",
);
run("vp", ["-C", "apps/web", "exec", "cf", "deploy"]);

if (firstUpload) {
  const after = await readAccount(workerName, stateStore.workerName);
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
  alchemy(["deploy", "--stage", STAGE, "--yes"], { env: second });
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
