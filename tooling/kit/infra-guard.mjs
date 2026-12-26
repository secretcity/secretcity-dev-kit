// The checks that need no account: arguments, the caller's environment, names and display
// escaping. Each returns a problem sentence (or nothing); the commands turn it into `STOP:`.
// docs/design/guarded-apply.md lists the cases in "Must refuse"; infra-guard.test.mjs holds one
// test per row.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { parse as parseYaml } from "yaml";
import { parsePlanCode } from "./plan-code.mjs";

/** Exit codes of the four `infra:*` commands. */
export const EXIT = Object.freeze({ done: 0, usage: 2, stopped: 3, drift: 4, incomplete: 5 });

/** A refusal. `exit` is 3 unless the work had begun. */
export class Stop extends Error {
  constructor(message, exit = EXIT.stopped) {
    super(message);
    this.name = "Stop";
    this.exit = exit;
  }
}
/** A usage error (exit 2). */
export class Usage extends Stop {
  constructor(message) {
    super(message, EXIT.usage);
    this.name = "Usage";
  }
}

/** Variables that mean a runner, not a person, started the command. Any value counts, even `false`. */
export const CI_MARKERS = [
  "CI",
  "GITHUB_ACTIONS",
  "GITLAB_CI",
  "BUILDKITE",
  "CIRCLECI",
  "JENKINS_URL",
  "TRAVIS",
  "TF_BUILD",
  "CODEBUILD_BUILD_ID",
  "WORKERS_CI",
];

/** The variables Alchemy's own agent check reads (alchemy/src/Util/interactive.ts:31-63). */
export const AGENT_MARKERS = [
  "AI_AGENT",
  "CLAUDECODE",
  "CLAUDE_CODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "REPL_ID",
  "GEMINI_CLI",
  "CODEX_SANDBOX",
  "CODEX_THREAD_ID",
  "CODEX_CLI",
  "OPENCODE",
  "AUGMENT_AGENT",
  "GOOSE_PROVIDER",
  "JUNIE_DATA",
  "JUNIE_SHIM_PATH",
  "AIDER_MODEL",
  "CURSOR_AGENT",
];

const isSet = (env, name) => env[name] !== undefined && env[name] !== "";

/**
 * The pull request Preview workflow sets KIT_PREVIEW_OWNER; in a production run it would switch the
 * stack to the default state store as the file loads, after the store was checked. Every guarded
 * command (plan, drift, apply, unlock) refuses it up front. Plan and drift are read-only and run
 * from agents too, so they call only this check, not {@link environmentProblem}.
 */
export function previewOwnerProblem(env) {
  if (!isSet(env ?? {}, "KIT_PREVIEW_OWNER")) return undefined;
  return "the KIT_PREVIEW_OWNER variable is set, which marks a pull request Preview run. Production is never planned or applied that way: unset KIT_PREVIEW_OWNER and run this again";
}

/**
 * Why this process is not a person at a terminal, or `undefined`. Advisory against a determined
 * agent (it can change its own environment); the permission rules that refuse `infra:apply` and
 * `infra:unlock` outright are the enforcing guard.
 */
export function environmentProblem({ env, stdinIsTTY, stdoutIsTTY }) {
  for (const name of CI_MARKERS) {
    if (isSet(env, name)) {
      return `the ${name} variable is set, which means a runner started this. A person applies production, at their own terminal: unset ${name} there and run this again`;
    }
  }
  // Alchemy's dev mode is never a production apply. Any value counts, even an empty one.
  if (env.ALCHEMY_DEV !== undefined) {
    return "the ALCHEMY_DEV variable is set, which puts Alchemy in dev mode. Production is never applied that way: unset ALCHEMY_DEV and run this again";
  }
  const preview = previewOwnerProblem(env);
  if (preview) return preview;
  for (const name of AGENT_MARKERS) {
    if (isSet(env, name)) {
      return `the ${name} variable is set, which means an agent started this. A person runs this, at their own terminal`;
    }
  }
  if (/\.pi[\\/]agent/.test(env.PATH ?? "")) {
    return "the PATH shows a coding agent's folder, so an agent started this. A person runs this, at their own terminal";
  }
  if (/devin/.test(env.EDITOR ?? "")) {
    return "the EDITOR variable names an agent, so an agent started this. A person runs this, at their own terminal";
  }
  if (!stdinIsTTY || !stdoutIsTTY) {
    return "standard input and output are not both a terminal. This step needs a person to type the stage name; it never runs from a pipe or a file";
  }
  return undefined;
}

/** `CLOUDFLARE_API_KEY` and `CLOUDFLARE_EMAIL` would be used if the token were missing; refuse them outright. */
export function globalKeyProblem(env) {
  for (const name of ["CLOUDFLARE_API_KEY", "CLOUDFLARE_EMAIL"]) {
    if (isSet(env, name)) {
      return `${name} is set. This command uses the scoped API token only; unset ${name} so the global key can never stand in for it`;
    }
  }
  return undefined;
}

/** The control-character, format-character and non-ASCII escape every printed plan value goes through. */
export function escapeForDisplay(text) {
  let out = "";
  for (const symbol of String(text)) {
    const code = symbol.codePointAt(0);
    out += code >= 0x20 && code <= 0x7e ? symbol : `\\u{${code.toString(16)}}`;
  }
  return out;
}

const PREVIEW_STAGE_WHOLE = /^pr-[1-9][0-9]*$/;
const PREVIEW_SEGMENT = /(^|-)pr-[1-9][0-9]*(-|$)/;

/** A stage that is exactly `pr-<n>` (the whole string, no flags). */
export const isPreviewStageText = (text) =>
  typeof text === "string" && PREVIEW_STAGE_WHOLE.test(text);
/** An id (stack, store, bucket) that has a `pr-<n>` segment anywhere, which a Preview teardown could match. */
export const hasPreviewSegment = (text) => typeof text === "string" && PREVIEW_SEGMENT.test(text);

/**
 * Checks a `--stage` value against the stages a command allows: `["prod"]` here. A stage that is
 * `pr-<n>` is named as such so the message says why it is not accepted. Returns the checked
 * string, which is the one to pass on.
 */
export function parseStage(value, allowed = ["prod"]) {
  if (typeof value === "string" && allowed.includes(value)) return value;
  if (isPreviewStageText(value) && allowed.includes("pr")) return value;
  throw new Usage(
    `--stage takes ${allowed.map((stage) => (stage === "pr" ? "pr-<number>" : stage)).join(" or ")} and nothing else`,
  );
}

/**
 * `vp run <script> -- <arguments>` hands the script a leading `--`. One is accepted and dropped;
 * a second is an argument like any other, and every parser refuses it.
 */
export function withoutLeadingSeparator(argv) {
  return argv[0] === "--" ? argv.slice(1) : argv;
}

/** Reads the flags of `plan` and `drift`: `[--stage prod] [--json]`, each at most once. */
export function parsePlanArguments(given) {
  const argv = withoutLeadingSeparator(given);
  let stage = "prod";
  let json = false;
  let sawStage = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") {
      if (json) throw new Usage("--json was given twice");
      json = true;
    } else if (arg === "--stage") {
      if (sawStage) throw new Usage("--stage was given twice");
      sawStage = true;
      stage = parseStage(argv[(index += 1)]);
    } else {
      throw new Usage(
        `the argument ${JSON.stringify(escapeForDisplay(arg))} is not allowed; the flags are --stage prod and --json`,
      );
    }
  }
  return { stage, json };
}

/** Reads `infra:apply`: exactly one code, optionally `--allow-destroy` once. */
export function parseApplyArguments(given) {
  const argv = withoutLeadingSeparator(given);
  let allowDestroy = false;
  const positionals = [];
  for (const arg of argv) {
    if (typeof arg === "string" && Buffer.byteLength(arg, "utf8") > 64) {
      throw new Usage("an argument is far too long to be a plan code");
    }
    if (arg === "--allow-destroy") {
      if (allowDestroy) throw new Usage("--allow-destroy was given twice");
      allowDestroy = true;
    } else if (typeof arg === "string" && arg.startsWith("--")) {
      throw new Usage(
        `the flag ${JSON.stringify(escapeForDisplay(arg))} is not allowed; the only flag is --allow-destroy`,
      );
    } else {
      positionals.push(arg);
    }
  }
  if (positionals.length === 0)
    throw new Usage(
      "give the plan code that infra:plan printed, as in: vp run infra:apply ABCD-1234-EFGH",
    );
  if (positionals.length > 1) throw new Usage("give exactly one plan code");
  const parsed = parsePlanCode(positionals[0]);
  if (parsed.problem) throw new Usage(parsed.problem);
  return { code: parsed.code, allowDestroy };
}

/** Reads `infra:unlock`: exactly one lock id. */
export function parseUnlockArguments(given) {
  const argv = withoutLeadingSeparator(given);
  if (argv.length !== 1)
    throw new Usage("give exactly one lock id, as in: vp run infra:unlock -- <lock id>");
  const [lockId] = argv;
  if (typeof lockId !== "string" || !/^[0-9a-f]{32}$/.test(lockId)) {
    throw new Usage(
      "the lock id is 32 lowercase hexadecimal characters, as printed by the refusal that met the lock",
    );
  }
  return { lockId };
}

const ACCOUNT_ID = /^[0-9a-f]{32}$/;

/**
 * The production account the repository pins (`service.yaml` `cloudflare.accountId`) against the
 * one the credentials name. Returns a problem sentence or `undefined`.
 */
export function accountProblem({ stackKey, pinned, fromEnvironment }) {
  // The public reference has a separate pin. Never accept an app pin or an
  // environment-provided replacement when its reviewed digest is missing.
  if (stackKey === "reference") {
    if (typeof pinned !== "string" || !/^[a-f0-9]{64}$/.test(pinned)) {
      return "apps/reference/production-account.sha256 must contain one reviewed SHA-256 digest";
    }
    if (typeof fromEnvironment !== "string" || !ACCOUNT_ID.test(fromEnvironment)) {
      return "The reference account requires a 32-character lowercase hexadecimal CLOUDFLARE_ACCOUNT_ID";
    }
    if (createHash("sha256").update(fromEnvironment).digest("hex") !== pinned) {
      return "CLOUDFLARE_ACCOUNT_ID does not match the reviewed reference account";
    }
    return undefined;
  }
  if (pinned === undefined || pinned === null || pinned === "") {
    return "service.yaml cloudflare.accountId is empty. Put the 32-character id of the production account there (it identifies the account and is not a secret), commit it through a pull request, and run infra:plan again";
  }
  if (typeof pinned !== "string" || !ACCOUNT_ID.test(pinned)) {
    return "service.yaml cloudflare.accountId is not a 32-character lowercase hexadecimal account id";
  }
  if (typeof fromEnvironment !== "string" || !ACCOUNT_ID.test(fromEnvironment)) {
    return "CLOUDFLARE_ACCOUNT_ID is not a 32-character lowercase hexadecimal account id (no spaces, no capitals)";
  }
  if (pinned !== fromEnvironment) {
    return "CLOUDFLARE_ACCOUNT_ID is not the account service.yaml cloudflare.accountId pins, so this credential is for another account";
  }
  return undefined;
}

/** Stack and store names that a Preview teardown could mistake for a Preview. */
export function namesProblem({ stack, stateStore }) {
  if (typeof stack !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(stack)) {
    return "service.yaml id is not a valid stack name";
  }
  if (hasPreviewSegment(stack)) {
    return `service.yaml id ${stack} has a pr-<number> segment, which a Preview teardown would match. Choose another id`;
  }
  const worker = stateStore?.workerName;
  if (typeof worker === "string" && hasPreviewSegment(worker)) {
    return `the state store name ${worker} has a pr-<number> segment, which a Preview teardown would match. Choose another name`;
  }
  return undefined;
}

/** Installed versions of the two packages that decide the plan, read from `node_modules`. */
export function readInstalledToolVersions(fromUrl = import.meta.url) {
  const require = createRequire(fromUrl);
  const versionOf = (name) => {
    let folder = dirname(require.resolve(name));
    for (let depth = 0; depth < 8; depth += 1) {
      try {
        const manifest = JSON.parse(readFileSync(join(folder, "package.json"), "utf8"));
        if (manifest.name === name) return manifest.version;
      } catch {
        // not this folder
      }
      folder = dirname(folder);
    }
    return undefined;
  };
  return { alchemy: versionOf("alchemy"), cloudflare: versionOf("@alchemy.run/cloudflare") };
}

/** The versions the workspace catalog pins. */
export function readCatalogToolVersions(workspaceYamlText) {
  const catalog = parseYaml(workspaceYamlText)?.catalog ?? {};
  return { alchemy: catalog.alchemy, cloudflare: catalog["@alchemy.run/cloudflare"] };
}

/** Problem when the installed Alchemy packages are not the catalog's pins (a changed node_modules). */
export function toolProblem({ installed, catalog }) {
  for (const key of ["alchemy", "cloudflare"]) {
    if (typeof installed[key] !== "string" || installed[key] !== catalog[key]) {
      return `the installed ${key === "alchemy" ? "alchemy" : "@alchemy.run/cloudflare"} is ${installed[key] ?? "not found"} but the workspace catalog pins ${catalog[key] ?? "nothing"}. Run: vp install --frozen-lockfile`;
    }
  }
  return undefined;
}
