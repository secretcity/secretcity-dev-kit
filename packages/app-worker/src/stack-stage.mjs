// Stage names and what each kind of stage means for the Alchemy stack (alchemy.run.ts). Pure
// functions with no file, network or environment access, so the rules that keep sign-in closed and
// keep stages from sharing a physical resource are tested without Alchemy or an account. Plain
// JavaScript, so the stack, the kit's scripts and the tests all load it the same way.

/** The pattern every preview stage matches. No flags: not case-insensitive, not multiline, not global. */
export const PREVIEW_STAGE_PATTERN = /^pr-[1-9][0-9]{0,8}$/;

/** Largest pull request number accepted (nine digits). */
export const MAX_PULL_REQUEST_NUMBER = 999_999_999;

/** The longest preview stage name: `pr-` and nine digits. */
const MAX_STAGE_LENGTH = 12;

/** The longest a Worker name can be so `<name>.<subdomain>.workers.dev` stays a valid DNS label. */
const MAX_WORKER_NAME_LENGTH = 63;

/**
 * True only for a string of at most 12 characters that matches {@link PREVIEW_STAGE_PATTERN}
 * exactly. Never trims, normalises (NFC or NFKC) or lower-cases its input.
 */
export function isPreviewStage(stage) {
  return (
    typeof stage === "string" &&
    stage.length <= MAX_STAGE_LENGTH &&
    PREVIEW_STAGE_PATTERN.test(stage)
  );
}

/** `pr-<n>` for a number taken from the event payload. Strings are refused. */
export function previewStageName(n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > MAX_PULL_REQUEST_NUMBER) {
    throw new Error("A pull request number must be a whole number from 1 to 999999999.");
  }
  return `pr-${n}`;
}

/**
 * The Worker's name in a preview stage: `<stackId>-<stage>`. Throws past 63 characters, the limit
 * of a DNS label, so `<name>.<subdomain>.workers.dev` stays valid.
 */
export function previewWorkerName(stackId, stage) {
  const name = `${stackId}-${stage}`;
  if (name.length > MAX_WORKER_NAME_LENGTH) {
    throw new Error(
      `The Worker name ${name} is longer than ${MAX_WORKER_NAME_LENGTH} characters; shorten service.yaml id.`,
    );
  }
  return name;
}

/** The one production stage. */
export const PRODUCTION_STAGE = "prod";

/** The one stage `vp run dev` uses. */
export const LOCAL_STAGE = "local";

/**
 * The kind of a stage: `local` under `alchemy dev`, `production` for `prod`, `preview` for `pr-<n>`.
 * Anything else is refused, so a stage typed by hand never gets a production-like stack. Dev mode
 * with any stage but `local` is refused too: ALCHEMY_DEV in the environment of a `prod` or `pr-<n>`
 * run would otherwise pick local state and a local-looking stack for it.
 */
export function stageKind(stage, { isLocalDev }) {
  if (isLocalDev) {
    if (stage !== LOCAL_STAGE) {
      throw new Error(
        `Alchemy is in dev mode (ALCHEMY_DEV) with the stage "${String(stage)}"; dev mode takes only the stage ${LOCAL_STAGE}. Unset ALCHEMY_DEV for ${PRODUCTION_STAGE} and pr-<n>.`,
      );
    }
    return "local";
  }
  if (stage === PRODUCTION_STAGE) return "production";
  if (isPreviewStage(stage)) return "preview";
  throw new Error(
    `stage "${String(stage)}" is not ${PRODUCTION_STAGE} or pr-<n>. Production is ${PRODUCTION_STAGE}; Previews are pr-<n>; vp run dev uses a local stage.`,
  );
}

/** The Worker's physical name: the stack id in production, `<id>-<stage>` everywhere else. */
export function workerNameFor(kind, stackId, stage) {
  if (kind === "production") return stackId;
  if (kind === "preview") return previewWorkerName(stackId, stage);
  return `${stackId}-${stage}`.slice(0, 63);
}

/**
 * A resource's physical name: `<id>-<base>` in production, `<id>-<base>-<stage>` elsewhere, so a
 * stage other than production never shares a resource with production, and a destroy of a Preview
 * can only touch resources named for that Preview. The stage is kept whole: a name that would
 * pass 63 characters is refused rather than cut, because a cut could drop the stage.
 */
export function resourceNameFor(kind, stackId, stage, base) {
  const name = kind === "production" ? `${stackId}-${base}` : `${stackId}-${base}-${stage}`;
  if (name.length > 63) {
    throw new Error(
      `The resource name ${name} is longer than 63 characters; shorten service.yaml id.`,
    );
  }
  return name;
}

/** The `APP_ENV` value a stage binds. */
export function appEnvironmentFor(kind) {
  return kind === "production" ? "production" : kind === "preview" ? "preview" : "local";
}

/**
 * The sign-in values a stage that declares no Access application takes from the environment
 * (`PREVIEW_ACCESS_AUD`, `PREVIEW_ACCESS_TEAM_DOMAIN`, `PREVIEW_VERIFIER_CLIENT_ID`). Missing or
 * blank gives empty strings, which the Worker answers by refusing every request (fail closed).
 */
export function previewSignInFrom(environment) {
  const read = (name) => (typeof environment?.[name] === "string" ? environment[name].trim() : "");
  return {
    accessAudience: read("PREVIEW_ACCESS_AUD"),
    accessTeamDomain: read("PREVIEW_ACCESS_TEAM_DOMAIN"),
    agentClientId: read("PREVIEW_VERIFIER_CLIENT_ID"),
  };
}

/** The `--stage` value of a command line (`--stage x` or `--stage=x`), or "" when there is none. */
export function stageFromArgv(argv) {
  const list = Array.isArray(argv) ? argv : [];
  for (let index = 0; index < list.length; index += 1) {
    const argument = String(list[index]);
    if (argument === "--stage") return typeof list[index + 1] === "string" ? list[index + 1] : "";
    if (argument.startsWith("--stage=")) return argument.slice("--stage=".length);
  }
  return "";
}

/**
 * Whether this run is a Preview, judged as the stack file loads (the state store is chosen before
 * the stage is known to the program): the command line names a `pr-<n>` stage, or the preview owner
 * variable is set. The owner variable is set only by the Preview workflow, and the stack stops
 * (alchemy.run.ts) when it is set for any stage that is not a Preview, so it cannot make a
 * production run use the Preview store, only a Preview run use it.
 */
export function isPreviewRun({ argv, env }) {
  const owner = typeof env?.KIT_PREVIEW_OWNER === "string" ? env.KIT_PREVIEW_OWNER.trim() : "";
  return isPreviewStage(stageFromArgv(argv)) || owner !== "";
}
