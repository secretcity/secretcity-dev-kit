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
import { isPreviewStage } from "./preview-stage.mjs";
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

/** The one stage `vp run dev` uses; its state is local and its resources are emulated. */
export const LOCAL_STAGE = "local";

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

/** Issued by {@link confirmStoreCurrent}; `alchemyInvocation` accepts no other. */
const issuedTokens = new WeakSet();

/**
 * Runs the read-only check and, only when the store is present and current, returns the token
 * `alchemyInvocation` needs before it passes `--yes` or `-y` through in a caller's `args`. A store
 * that is missing, outdated or cannot be told throws, so the token exists only in a process whose
 * own check just said `current`. `checkOptions` are those of {@link checkStateStore}.
 */
export async function confirmStoreCurrent(checkOptions) {
  const result = await checkStateStore(checkOptions);
  if (result.store !== "current") {
    throw new Error(
      `the state store is ${result.store}${result.reason ? ` (${result.reason})` : ""}; only \`vp run state:bootstrap\` changes that.`,
    );
  }
  const token = Object.freeze({ checkedCurrent: true });
  issuedTokens.add(token);
  return token;
}

// Options that change what Alchemy reads or where it acts. `--env-file` is read before the process
// environment, so a file with CI=false undoes the CI=true set here (alchemy/src/Util/ConfigProvider.ts:
// 142-144, used at Alchemist/Operations.ts:50-59); `--profile`, `--config`/`-c` point Alchemy at other
// credentials or another entrypoint, and so another store than the one the check read; `--adopt`
// takes over existing resources. They are refused for every kind. `--yes`/`-y` sets
// `updateStateStore`, so it is refused unless the caller holds a token from confirmStoreCurrent.
const REFUSED_OPTIONS = ["--env-file", "--profile", "--config", "--adopt"];
const YES_OPTIONS = ["--yes", "-y"];

function refuseRiskyArguments(args, storeChecked) {
  for (const arg of args) {
    const text = String(arg);
    const name = text.split("=")[0];
    if (REFUSED_OPTIONS.includes(name) || name === "-c") {
      throw new Error(
        `refusing the Alchemy option ${name}: it can change which credentials, entrypoint, environment file or resources Alchemy uses, and so undo the store guard.`,
      );
    }
    if (YES_OPTIONS.includes(name) && !issuedTokens.has(storeChecked ?? {})) {
      throw new Error(
        `refusing ${name}: it lets Alchemy create or upgrade the state store. Pass the \`storeChecked\` token that confirmStoreCurrent returns after \`state:check\` reads the store current in this process.`,
      );
    }
  }
}

/**
 * The one place the kit builds an Alchemy command line. `kind` is one of:
 *
 * - `plan`, `read`: read-only commands. Environment carries `CI=true`, so a missing or outdated
 *   store is refused, never created or upgraded.
 * - `deploy`: `alchemy deploy --yes`. `--yes` makes Alchemy create or upgrade a store even in CI,
 *   so this refuses unless the caller passes `storeState: "current"` from a check it just ran.
 * - `dev`: `alchemy dev` always upgrades an outdated store and creates a missing one, CI or not
 *   (alchemy/src/Cli/exec.ts:78). So the kit starts it with local state only: the stack keeps state
 *   under `.alchemy/` when ALCHEMY_DEV is set, the child gets no Cloudflare or Alchemy
 *   credentials, no `.env` and the `local` stage. Dev needs no account and no store.
 * - `bootstrap`: `alchemy state bootstrap`, the one command that creates or upgrades the store. It
 *   refuses when the caller's environment sets `CI`, and removes `CI` from the child's.
 *
 * Returns `{ command, args, env }` for `spawnSync`. The base environment is never mutated.
 */
export function alchemyInvocation(
  kind,
  { env = {}, args = [], storeState, storeChecked, stage = STAGE } = {},
) {
  refuseRiskyArguments(args, storeChecked);
  const base = { ...env };
  // The stage is checked here, in JavaScript, and always passed as --stage: it is never left to
  // ALCHEMY_STAGE or to Alchemy's default (`live_$USER`), and ALCHEMY_STAGE is removed from the
  // child's environment. Flags that would change what an apply may do are never passed through.
  if (stage !== STAGE && !isPreviewStage(stage)) {
    throw new Error(
      `refusing to run Alchemy for the stage ${JSON.stringify(stage)}: only ${STAGE} and pr-<n> are allowed.`,
    );
  }
  const forbidden = args.find((arg) => /^--(?:stage|force)\b/.test(String(arg)));
  if (forbidden !== undefined) {
    throw new Error(
      `refusing to pass ${forbidden} to Alchemy: the kit sets the stage itself and never forces.`,
    );
  }
  delete base.ALCHEMY_STAGE;
  const alchemy = (...rest) => ["exec", "alchemy", ...rest];
  switch (kind) {
    case "plan":
      return {
        command: "vp",
        args: alchemy("plan", "--stage", stage, ...args),
        env: { ...base, CI: "true" },
      };
    case "read":
      return {
        command: "vp",
        args: alchemy("state", "read", ...args),
        env: { ...base, CI: "true" },
      };
    case "deploy":
      if (storeState !== "current") {
        throw new Error(
          "refusing to run `alchemy deploy --yes` unless the state store was just checked and is current: --yes lets Alchemy create or upgrade the store.",
        );
      }
      return {
        command: "vp",
        args: alchemy("deploy", "--stage", stage, "--yes", ...args),
        env: { ...base, CI: "true" },
      };
    case "dev": {
      // Local development never touches an account or the state store. The stack (alchemy.run.ts)
      // keeps state under .alchemy/ whenever ALCHEMY_DEV is set, which `alchemy dev` sets itself.
      // Every Cloudflare and Alchemy credential is removed from the child's environment, `.env`
      // is replaced by an empty file, and the stage is the local one, so a dev run cannot reach an
      // account even if the stack were changed to try.
      const child = Object.fromEntries(
        Object.entries(base).filter(([name]) => !/^(?:CLOUDFLARE_|ALCHEMY_|KIT_)/.test(name)),
      );
      return {
        command: "vp",
        args: alchemy("dev", "--stage", LOCAL_STAGE, "--env-file", "/dev/null", ...args),
        env: { ...child, CI: "true" },
      };
    }
    case "bootstrap": {
      if (base.CI !== undefined && base.CI !== "") {
        throw new Error(
          "refusing to bootstrap the state store with CI set: a person runs it at a terminal.",
        );
      }
      delete base.CI;
      return { command: "vp", args: alchemy("state", "bootstrap", ...args), env: base };
    }
    default:
      throw new Error(`unknown Alchemy command kind: ${kind}`);
  }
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
      problems.push(error instanceof Error ? error.message : "service.yaml could not be read");
    }
  }
  return {
    problems,
    token: credentials.values.CLOUDFLARE_API_TOKEN,
    accountId: credentials.values.CLOUDFLARE_ACCOUNT_ID,
    stateStore: manifest?.stateStore,
    stack: manifest?.id,
  };
}
