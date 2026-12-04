// Alchemy's state store and the retained export bucket: what exists, what is current, and how every
// Alchemy process the kit starts is kept from creating or upgrading the store by accident.
// docs/state.md explains the design; this file is its code. Pure functions and injected readers,
// so the tests run without a Cloudflare account.
//
// Why this exists. Alchemy's `Cloudflare.state()` creates a missing store, and upgrades an outdated
// one, as a side effect of any command that loads the stack, a plan included. Its own guard is the
// CI variable: with CI=true a missing or outdated store is refused unless `--yes` was passed
// (node_modules/alchemy/src/State/Provisioning.ts: the policy comment at lines 9-12, the CI flag at
// line 14, `deployMissing` refusing at line 57, `upgradeOutdated` refusing at line 74; the Cloudflare
// store reads the same flag at @alchemy.run/cloudflare src/StateStore/State.ts:53 and 83). Three
// Alchemy paths ignore CI: `alchemy dev` and
// `alchemy state bootstrap` pass `updateStateStore: true` (alchemy/src/Cli/exec.ts:78 and
// alchemy/src/Alchemist/State.ts:190), and `alchemy deploy --yes` does too
// (alchemy/src/Cli/commands/deploy.ts:161). `alchemyInvocation` below is the one place the kit builds
// an Alchemy command line, and it applies those facts.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { escapeForDisplay } from "./infra-guard.mjs";
import {
  STAGE,
  STATE_STORE_WORKER,
  parseDotEnv,
  readManifest,
  resolveCredentials,
} from "./deploy-steps.mjs";

/**
 * Exit codes of `vp run state:check`. Zero means nothing to do; every other value means someone
 * must look. 2 is a usage error, as in the other kit scripts.
 */
export const CHECK_EXIT = Object.freeze({
  current: 0,
  missing: 10,
  outdated: 11,
  unknown: 20,
});

/** The text binding Alchemy writes on the store Worker with the version it deployed (Deploy.ts:123, 211). */
export const STATE_STORE_VERSION_BINDING = "ALCHEMY_STATE_STORE_VERSION";

/**
 * The retained bucket for state exports: the state store's Worker name plus `-exports`, with any
 * `_` written as `-` (bucket names take lowercase letters, digits and hyphens). One store, one
 * bucket, and the bucket belongs to the account, never to an app stack. `alchemy-state-store`
 * (the default) gives `alchemy-state-store-exports`.
 */
export function exportBucketName(workerName = STATE_STORE_WORKER) {
  const name = `${workerName.replaceAll("_", "-")}-exports`;
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(name)) {
    throw new Error(`The state store name ${workerName} does not make a valid bucket name.`);
  }
  return name;
}

/**
 * The state store version this kit's Alchemy deploys, from the `STATE_STORE_VERSION` constant in
 * Alchemy's own source (@alchemy.run/cloudflare src/StateStore/Api.ts:42). Alchemy does not export
 * it, so the kit reads the number out of the installed source; a source it cannot read or parse
 * gives `undefined`, and the check then says it cannot tell.
 */
export function parseExpectedStoreVersion(source) {
  const match = /export const STATE_STORE_VERSION\s*=\s*(\d+)\b/.exec(String(source ?? ""));
  return match ? Number(match[1]) : undefined;
}

/** Reads {@link parseExpectedStoreVersion} from the Alchemy package this repository installed. */
export function readExpectedStoreVersion(fromUrl = import.meta.url) {
  try {
    const require = createRequire(fromUrl);
    // The package's entry sits under lib/; walk up to the folder whose package.json names it.
    let folder = dirname(require.resolve("@alchemy.run/cloudflare"));
    for (let depth = 0; depth < 6; depth += 1) {
      try {
        const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
        if (manifest.name === "@alchemy.run/cloudflare") break;
      } catch {
        // not this folder
      }
      folder = dirname(folder);
    }
    return parseExpectedStoreVersion(readFileSync(join(folder, "src/StateStore/Api.ts"), "utf8"));
  } catch {
    return undefined;
  }
}

const errorCodes = (body) =>
  (Array.isArray(body?.errors) ? body.errors : [])
    .map((error) => error?.code)
    .filter((code) => typeof code === "number");

/**
 * Where a Cloudflare client lets the check read from. It has one method, `get`, so a check cannot
 * write: `get(path)` resolves `{ status, ok, body }`.
 */
export function makeReader({
  token,
  fetchImpl = fetch,
  base = "https://api.cloudflare.com/client/v4",
  timeoutMs = 30_000,
}) {
  return {
    async get(path) {
      // A request that hangs ends in a TimeoutError, which the callers read as "cannot tell".
      const response = await fetchImpl(`${base}${path}`, {
        method: "GET",
        headers: { authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await response.json().catch(() => ({}));
      return { status: response.status, ok: response.ok && body.success !== false, body };
    },
  };
}

/** `unknown` result with the reason, so a check that cannot tell never reads as missing. */
const unknown = (reason) => ({ state: "unknown", reason });

/** Reads the store Worker's settings and says whether it exists and which version it records. */
async function observeStore({ reader, accountId, workerName }) {
  const response = await reader.get(
    `/accounts/${accountId}/workers/scripts/${workerName}/settings`,
  );
  if (response.status === 401 || response.status === 403) {
    return unknown(
      "Cloudflare refused the token (HTTP " +
        response.status +
        "); it needs Workers Scripts: Read, so a missing store cannot be told from one it may not see",
    );
  }
  if (response.status === 404) {
    const message = JSON.stringify(response.body?.errors ?? []);
    if (errorCodes(response.body).includes(10007) || /has no versions/i.test(message)) {
      return { state: "absent" };
    }
    return unknown("Cloudflare answered 404 without saying the Worker does not exist");
  }
  if (!response.ok)
    return unknown(`Cloudflare answered HTTP ${response.status} reading the Worker`);
  const bindings = Array.isArray(response.body?.result?.bindings)
    ? response.body.result.bindings
    : [];
  const binding = bindings.find((entry) => entry?.name === STATE_STORE_VERSION_BINDING);
  const observed = typeof binding?.text === "string" ? Number(binding.text) : Number.NaN;
  if (!Number.isInteger(observed)) {
    return unknown(
      `the Worker ${workerName} exists but records no store version (an older Alchemy deployed it); run \`vp exec alchemy state bootstrap\` by hand to look`,
    );
  }
  return { state: "present", observed };
}

/** Is the custom domain attached to the store Worker? `true`, `false`, or an `unknown` result. */
async function observeDomain({ reader, accountId, workerName, domain }) {
  const response = await reader.get(
    `/accounts/${accountId}/workers/domains?hostname=${encodeURIComponent(domain)}`,
  );
  if (!response.ok)
    return unknown(`Cloudflare answered HTTP ${response.status} reading the domain`);
  const entries = Array.isArray(response.body?.result) ? response.body.result : [];
  const owned = entries.filter((entry) => entry?.hostname === domain);
  if (owned.length === 0) return { attached: false };
  if (owned.some((entry) => entry?.service === workerName)) return { attached: true };
  return unknown(`the hostname ${domain} is attached to another Worker`);
}

/** Is the export bucket there? `present`, `missing` or `unknown`. */
async function observeBucket({ reader, accountId, bucketName }) {
  const path = `/accounts/${accountId}/r2/buckets/${bucketName}`;
  const response = await reader.get(path);
  if (!response.ok) {
    const codes = errorCodes(response.body);
    if (response.status === 404 && (codes.length === 0 || codes.includes(10006))) return "missing";
    return "unknown";
  }
  // The bucket holds decrypted state, so it must stay private: no r2.dev address and no custom
  // domain (docs/state.md). Both are read with the same kind of GET. An answer that does not have
  // the expected shape is "unknown", never "private".
  const managed = await reader.get(`${path}/domains/managed`);
  const custom = await reader.get(`${path}/domains/custom`);
  if (!managed.ok || !custom.ok) return "unknown";
  const enabled = managed.body?.result?.enabled;
  const domains = custom.body?.result?.domains;
  if (typeof enabled !== "boolean" || !Array.isArray(domains)) return "unknown";
  return enabled || domains.length > 0 ? "public" : "present";
}

/**
 * Read-only check of the configured state store and the retained export bucket. It reads through
 * `reader.get` only. Returns `{ store, reason, observed, expected, bucket, bucketName }` where
 * `store` is exactly one of `missing`, `current`, `outdated` or `unknown` (cannot tell), and
 * `bucket` is `present`, `missing` or `unknown`.
 *
 * `local` is the `backend: local` setting: state is kept on this machine, there is no store to
 * create, and the store reads as `current`.
 */
export async function checkStateStore({ reader, accountId, stateStore, expectedVersion }) {
  const workerName = stateStore.workerName ?? STATE_STORE_WORKER;
  const bucketName = exportBucketName(workerName);
  const bucket = await observeBucket({ reader, accountId, bucketName });
  const base = { bucket, bucketName, workerName, expected: expectedVersion };

  if (stateStore.backend === "local") {
    return {
      ...base,
      store: "current",
      reason:
        "state is kept on this machine (service.yaml alchemy.stateStore.backend: local); there is no store to create",
    };
  }
  if (!Number.isInteger(expectedVersion)) {
    return {
      ...base,
      store: "unknown",
      reason:
        "this kit's Alchemy does not say which store version it expects (its source could not be read)",
    };
  }

  const found = await observeStore({ reader, accountId, workerName });
  if (found.state === "absent") {
    return { ...base, store: "missing", reason: `no Worker named ${workerName} in this account` };
  }
  if (found.state === "unknown") return { ...base, store: "unknown", reason: found.reason };

  const withObserved = { ...base, observed: found.observed };
  if (found.observed > expectedVersion) {
    return {
      ...withObserved,
      store: "unknown",
      reason: `the store runs version ${found.observed}, newer than this kit's Alchemy (${expectedVersion}); Alchemy refuses to touch it. Take a newer kit release`,
    };
  }
  if (found.observed < expectedVersion) {
    return {
      ...withObserved,
      store: "outdated",
      reason: `the store runs version ${found.observed}; this kit's Alchemy expects ${expectedVersion}`,
    };
  }
  if (stateStore.domain) {
    const domain = await observeDomain({
      reader,
      accountId,
      workerName,
      domain: stateStore.domain,
    });
    if (domain.state === "unknown")
      return { ...withObserved, store: "unknown", reason: domain.reason };
    if (!domain.attached) {
      return {
        ...withObserved,
        store: "outdated",
        reason: `the store is current but ${stateStore.domain} is not attached to it`,
      };
    }
  }
  return { ...withObserved, store: "current", reason: `version ${found.observed}` };
}

/**
 * The exit code `vp run state:check` ends with. A current store whose export bucket is missing
 * still needs `vp run state:bootstrap` (it creates the bucket), so it exits with the outdated code;
 * a bucket that cannot be read exits as cannot-tell.
 */
export function checkExitCode(result) {
  if (result.store !== "current") return CHECK_EXIT[result.store] ?? CHECK_EXIT.unknown;
  if (result.bucket === "missing") return CHECK_EXIT.outdated;
  if (result.bucket === "unknown" || result.bucket === "public") return CHECK_EXIT.unknown;
  return CHECK_EXIT.current;
}

/** The lines `vp run state:check` prints: the store's verdict first, then the bucket's presence. */
export function checkReport(result) {
  const lines = [
    `state-store: ${result.store} (${result.workerName}${result.reason ? `: ${result.reason}` : ""})`,
    `export-bucket: ${result.bucket} (${result.bucketName})`,
  ];
  if (result.bucket === "public") {
    lines.push(
      `STOP: the export bucket ${result.bucketName} is reachable from the internet (an r2.dev address or a custom domain is on). It holds decrypted state: turn public access off in the dashboard (R2, the bucket, Settings) before any export.`,
    );
  }
  if (result.store === "current" && result.bucket === "missing") {
    lines.push(
      "The store is current but the export bucket is missing: `vp run state:bootstrap` creates it.",
    );
  } else if (result.store === "missing" || result.store === "outdated") {
    lines.push(
      "A person runs `vp run state:bootstrap` to create or upgrade it; no other command does.",
    );
  }
  return lines;
}

/** What `vp run state:bootstrap` will do, as sentences, from a check result. Empty means nothing. */
export function bootstrapPlan(result, stateStore) {
  const steps = [];
  const workerName = result.workerName;
  if (stateStore.backend !== "local") {
    if (result.store === "missing") {
      steps.push(
        `create the Alchemy state store, a Worker named ${workerName} with a Durable Object and two values in Secrets Store (an access token and an encryption key)${stateStore.domain ? `, served on https://${stateStore.domain}` : ""}`,
      );
    } else if (result.store === "outdated") {
      steps.push(
        `upgrade the Alchemy state store ${workerName} in place${result.observed === undefined ? "" : ` (version ${result.observed} to ${result.expected})`}; its state is kept`,
      );
    }
  }
  if (result.bucket === "missing") {
    steps.push(
      `create the R2 bucket ${result.bucketName}, private, for state exports. No app stack owns it, so \`alchemy destroy\` cannot remove it`,
    );
  }
  return steps;
}

/** token -> what it was issued for. Only {@link confirmStoreCurrent} writes here. */
const issuedTokens = new WeakMap();

/** How long a token is good for. A deploy asks for a fresh one right before each apply. */
export const STORE_TOKEN_MAX_AGE_MS = 10 * 60 * 1000;

/** The name a stack's store goes by in a token: its Worker, or `local` for `backend: local`. */
export function storeNameOf(stateStore) {
  return stateStore?.backend === "local" ? "local" : (stateStore?.workerName ?? STATE_STORE_WORKER);
}

/**
 * Runs the read-only check and, only when the store is present and current, returns the token
 * `alchemyInvocation` needs for every `--yes` (the deploy kind adds one), and the guarded apply's engine
 * needs to apply (`assertStoreChecked`). A store that is missing, outdated or cannot be told throws, so a
 * token exists only in a process whose own check just said `current`. The token is bound to the account id,
 * the store's name and the stage it was checked for, and is refused for any other, or after
 * {@link STORE_TOKEN_MAX_AGE_MS}. `checkOptions` are those of {@link checkStateStore}, plus an optional
 * `stage` (default `prod`). The issue time is `Date.now()` taken here: there is no option a caller can set
 * to make a token look newer, so an expired one cannot be kept alive.
 */
export async function confirmStoreCurrent({
  stage = STAGE,
  reader,
  accountId,
  stateStore,
  expectedVersion,
}) {
  if (!STAGE_PATTERN.test(stage)) throw new Error(`not a stage the kit deploys: ${stage}`);
  const result = await checkStateStore({ reader, accountId, stateStore, expectedVersion });
  if (result.store !== "current") {
    throw new Error(
      `the state store is ${result.store}${result.reason ? ` (${result.reason})` : ""}; only \`vp run state:bootstrap\` changes that.`,
    );
  }
  const token = Object.freeze({});
  issuedTokens.set(token, {
    accountId,
    storeName: storeNameOf(stateStore),
    stage,
    issuedAt: Date.now(),
  });
  return token;
}

/**
 * Throws unless `token` came from {@link confirmStoreCurrent} for exactly this account, store and stage,
 * less than ten minutes ago by the real clock. The guarded apply's engine calls it before it applies.
 */
export function assertStoreChecked(token, { env, stateStore, stage = STAGE }) {
  requireToken(
    token,
    { env, stateStore, stage, now: Date.now() },
    "an apply needs a fresh store check",
  );
}

/** The stages the kit deploys: `prod`, and `pr-<n>` for a pull request's Preview. */
const STAGE_PATTERN = /^(prod|pr-[1-9][0-9]*)$/;
/** A state path: `<stack>/<stage>` or `<stack>/<stage>/output`. */
const STATE_PATH_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\/(prod|pr-[1-9][0-9]*)(?:\/output)?$/;
const LOG_LEVELS = ["error", "warn", "info", "debug"];

/** The only ALCHEMY_* variables a person's shell may hand to an Alchemy child: output and telemetry. */
export const ALCHEMY_PASSED_THROUGH = Object.freeze([
  "ALCHEMY_TELEMETRY_DISABLED",
  "ALCHEMY_NO_TUI",
  "ALCHEMY_PLAIN",
]);

const refuse = (message) => new Error(`refusing: ${message}`);

/**
 * Caller arguments are an allowlist, not a blocklist: `--stage <value>` or `--stage=<value>` with a
 * value that is wholly `prod` or `pr-<n>`, and `--yes`. Anything else is refused: a positional (it
 * would name another entrypoint, and so another state store), a clustered short option such as `-yc`,
 * any other `=` form, any other flag (`--env-file` beats the process environment, so a file with
 * CI=false undoes the CI=true set here (alchemy/src/Util/ConfigProvider.ts:142-144); `--profile`,
 * `--config`, `-c` and `--adopt` move Alchemy to other credentials, another entrypoint or resources
 * it does not own). The kit picks the entrypoint itself. Returns `{ stage, yes }`.
 */
function parseCallerArguments(args) {
  let stage;
  let yes = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = String(args[index]);
    if (arg === "--yes") {
      yes = true;
    } else if (arg === "--stage" || arg.startsWith("--stage=")) {
      const value = arg === "--stage" ? args[(index += 1)] : arg.slice("--stage=".length);
      if (stage !== undefined) throw refuse("--stage given twice.");
      if (typeof value !== "string" || !STAGE_PATTERN.test(value)) {
        throw refuse("--stage takes `prod` or `pr-<number>` and nothing else.");
      }
      stage = value;
    } else {
      throw refuse(
        `the argument ${JSON.stringify(arg)} is not allowed. Only --stage <prod|pr-N> and --yes are; the kit picks the entrypoint, credentials and environment itself.`,
      );
    }
  }
  return { stage, yes };
}

/** Throws unless `token` was issued for exactly this account, store and stage and is fresh. */
function requireToken(token, { env, stateStore, stage, now }, why) {
  const issued = typeof token === "object" && token !== null ? issuedTokens.get(token) : undefined;
  if (issued === undefined) {
    throw refuse(
      `${why}. Pass the \`storeChecked\` token that confirmStoreCurrent returns after \`state:check\` reads the store current in this process.`,
    );
  }
  if (stateStore === undefined) {
    throw refuse("a token is checked against `stateStore`, which was not given.");
  }
  if (issued.accountId !== env.CLOUDFLARE_ACCOUNT_ID) {
    throw refuse("the token was issued for another Cloudflare account than this invocation names.");
  }
  if (issued.storeName !== storeNameOf(stateStore)) {
    throw refuse("the token was issued for another state store than this invocation uses.");
  }
  if (issued.stage !== stage) {
    throw refuse(`the token was issued for stage ${issued.stage}, not ${stage}.`);
  }
  if (now - issued.issuedAt > STORE_TOKEN_MAX_AGE_MS || now < issued.issuedAt) {
    throw refuse("the token is older than ten minutes; check the store again.");
  }
}

/** The names in `env` that belong to the baseline checker's own evaluation (BASELINE_CHECK_*). */
export function baselineCheckVariables(env) {
  return Object.keys(env).filter((name) => name.startsWith("BASELINE_CHECK_"));
}

/**
 * A sentence for a command that runs a real plan, deploy or destroy when the shell carries
 * BASELINE_CHECK_* variables (names only), or an empty string. They are leftovers of a checker run;
 * the commands refuse so that nothing is planned or deployed in a shell that looks like one.
 */
export function baselineCheckRefusal(env) {
  const names = baselineCheckVariables(env).map(escapeForDisplay);
  if (names.length === 0) return "";
  const one = names.length === 1;
  return `${names.join(", ")} ${one ? "is" : "are"} set in this shell. ${one ? "It belongs" : "They belong"} to the baseline checker, never to a plan or deploy, and could make this run bind a placeholder instead of your secrets. Unset ${one ? "it" : "them"} (in fish: set -e ${names.join("; set -e ")}) and run this again.`;
}

/**
 * The one place the kit builds an Alchemy command line. `kind` is one of:
 *
 * - `plan`: `alchemy plan`. Read-only. Environment carries `CI=true`, so a missing or outdated store
 *   is refused, never created or upgraded.
 * - `read`: `alchemy state read`. Takes `statePath` (`<stack>/<stage>` or `.../output`), and
 *   `recursive` and `logLevel` options, not positional arguments.
 * - `deploy`: `alchemy deploy --yes`. `--yes` makes Alchemy create or upgrade a store even in CI, so
 *   this needs `storeChecked`, `stateStore` and the account id in `env`.
 * - `destroy`: `alchemy destroy --stage <stage> --yes`, for the pull request Previews' teardown
 *   (tooling/kit/pr-preview.mjs). Same token as `deploy`: it destroys what the stage's state holds.
 * - `dev`: always refused. `alchemy dev` upgrades an outdated store and creates a missing one, CI or
 *   not (alchemy/src/Cli/exec.ts:78), and local dev goes through `localDevInvocation` (local-dev.mjs), which cannot reach the store.
 * - `bootstrap`: `alchemy state bootstrap`, the one command that creates or upgrades the store. It
 *   takes no arguments and refuses when the caller's environment sets `CI`; the child's has none.
 *
 * Options: `env`, `args` (see the allowlist above), `storeChecked` (a token from
 * {@link confirmStoreCurrent}, bound to account, store and stage, ten minutes), `stateStore` (the
 * `service.yaml` setting the token is compared with), `statePath`, `recursive` and `logLevel`.
 * Every `--yes`, whether the kind adds it or the caller passes it, needs the token, checked against
 * the real clock. Returns `{ command, args, env }` for `spawnSync`. The base environment is never mutated.
 */
export function alchemyInvocation(
  kind,
  { env = {}, args = [], storeChecked, stateStore, statePath, recursive = false, logLevel } = {},
) {
  // Every ALCHEMY_* variable is removed from the child's environment except the few that only
  // change how it prints or reports. ALCHEMY_STAGE: the stage is always passed as --stage.
  // ALCHEMY_DEV: dev mode would give a prod run local state and a local-looking stack
  // (alchemy.run.ts). ALCHEMY_PROFILE, ALCHEMY_STATE_STORE* and the rest: other credentials, stores
  // and entrypoints than the ones this invocation names.
  const base = Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !name.startsWith("BASELINE_CHECK_") &&
        (!name.startsWith("ALCHEMY_") || ALCHEMY_PASSED_THROUGH.includes(name)),
    ),
  );
  const alchemy = (...rest) => ["exec", "alchemy", ...rest];

  if (kind === "bootstrap") {
    if (args.length > 0) throw refuse("bootstrap takes no arguments.");
    if (base.CI !== undefined && base.CI !== "") {
      throw refuse("bootstrapping the state store with CI set: a person runs it at a terminal.");
    }
    delete base.CI;
    return { command: "vp", args: alchemy("state", "bootstrap"), env: base };
  }
  if (kind === "dev") {
    throw refuse(
      "Alchemy dev mode is not built here; `vp run dev` builds its own command with `localDevInvocation` (local-dev.mjs). `alchemy dev` through this function would create or upgrade the state store even with CI set.",
    );
  }
  if (!["plan", "read", "deploy", "destroy"].includes(kind)) {
    throw new Error(`unknown Alchemy command kind: ${kind}`);
  }

  let { stage = STAGE, yes } = parseCallerArguments(args);
  const ciEnv = { ...base, CI: "true" };

  if (kind === "read") {
    if (yes) throw refuse("`state read` takes no --yes.");
    if (typeof statePath !== "string" || !STATE_PATH_PATTERN.test(statePath)) {
      throw refuse("`state read` needs `statePath` as <stack>/<prod|pr-N>[/output].");
    }
    if (logLevel !== undefined && !LOG_LEVELS.includes(logLevel)) {
      throw refuse(`the log level ${String(logLevel)} is not one of ${LOG_LEVELS.join(", ")}.`);
    }
    return {
      command: "vp",
      args: alchemy(
        "state",
        "read",
        statePath,
        ...(recursive ? ["--recursive"] : []),
        ...(logLevel ? ["--log-level", logLevel] : []),
      ),
      env: ciEnv,
    };
  }

  if (kind === "deploy" || kind === "destroy") yes = true;
  if (yes) {
    requireToken(
      storeChecked,
      { env: base, stateStore, stage, now: Date.now() },
      "--yes lets Alchemy create or upgrade the state store",
    );
  }
  return {
    command: "vp",
    args: alchemy(kind, "--stage", stage, ...(yes ? ["--yes"] : [])),
    env: ciEnv,
  };
}

/**
 * What both state scripts need before they touch the account: the credentials (the environment
 * wins, the ignored `.env` fills gaps) and the state store setting from service.yaml.
 * `readText(path)` returns a file's text, or `undefined` when it is not there. Problems name
 * variables, never values.
 */
export function loadStateSettings({ root, env, readText }) {
  const dotEnvText = readText(`${root}.env`);
  const dotEnv = dotEnvText === undefined ? {} : parseDotEnv(dotEnvText);
  const credentials = resolveCredentials(env, dotEnv);
  const problems = [...credentials.problems];
  let manifest;
  const serviceText = readText(`${root}service.yaml`);
  if (serviceText === undefined) problems.push("service.yaml is missing");
  else {
    try {
      manifest = readManifest(serviceText);
    } catch (error) {
      problems.push(
        error instanceof Error ? escapeForDisplay(error.message) : "service.yaml could not be read",
      );
    }
  }
  return {
    problems,
    token: credentials.values.CLOUDFLARE_API_TOKEN,
    accountId: credentials.values.CLOUDFLARE_ACCOUNT_ID,
    stateStore: manifest?.stateStore,
    stack: manifest?.id,
    repository: manifest?.repository,
    pinnedAccount: manifest?.pinnedAccount,
  };
}
