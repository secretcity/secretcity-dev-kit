// The reference site's plan, offline (docs/reference-site.md). It runs apps/reference/alchemy.run.ts
// for real, with `alchemy` and `@alchemy.run/cloudflare` replaced by the recorders baseline-check
// uses (packages/baseline-check/src/stack-evaluator), so the stack's own logic (stage rule, names,
// domain switch) decides what is printed and nothing else does. No account, token, network or
// Alchemy state is involved, and nothing can be created. It is what `vp -C apps/reference run plan` prints
// and what the tests hold; the live plan and apply are the guarded commands (docs/reference-site.md).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { REFERENCE_DOMAIN_VARIABLE, REFERENCE_STAGE } from "../../apps/reference/stack-settings.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const stackFile = `${root}apps/reference/alchemy.run.ts`;
const evaluator = new URL("../../packages/baseline-check/src/stack-evaluator/", import.meta.url);
const CHILD = fileURLToPath(new URL("evaluate-stack-child.mjs", evaluator));
const REGISTER = new URL("register.mjs", evaluator).href;

/** The stages the plan evaluates: the one the stack deploys, and two it must refuse. */
const STAGES = { production: REFERENCE_STAGE, preview: "pr-1", other: "dev" };

/**
 * Evaluates the reference stack for each stage in a child Node. `env` is the environment the stack
 * reads (only KIT_REFERENCE_DOMAIN matters). Returns `{ name, stages: { <label>: { ok, workers,
 * resources } | { ok: false, error } } }`, or throws when the stack cannot be loaded at all.
 */
export function evaluateReferenceStack(env = {}) {
  const run = spawnSync(process.execPath, ["--import", REGISTER, CHILD], {
    cwd: `${root}apps/reference`,
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...process.env,
      // Read only from the caller's `env`, never from the machine's own setting.
      [REFERENCE_DOMAIN_VARIABLE]: "",
      ...env,
      ALCHEMY_DEV: "",
      BASELINE_CHECK_STACK_FILE: stackFile,
      BASELINE_CHECK_STAGES: JSON.stringify(STAGES),
    },
  });
  if (run.status !== 0) {
    const detail = (run.stderr || run.error?.message || "unknown error")
      .split("\n")
      .find((line) => /error/i.test(line));
    throw new Error(`the reference stack could not be evaluated: ${(detail ?? "unknown").trim()}`);
  }
  return JSON.parse(run.stdout);
}

/** The custom domain a recorded Worker asked for, or an empty string. */
export function domainOf(worker) {
  if (typeof worker.domain === "string") return worker.domain;
  if (typeof worker.domain?.name === "string") return worker.domain.name;
  return "";
}

/** One line per fact about the production stage's Worker, from what the recorder saw. */
function describeWorker(worker) {
  const assets = worker.assets ?? {};
  const bindings = Object.keys(worker.env ?? {});
  const domain = domainOf(worker);
  return [
    `create  Worker "${worker.name}"  (Website.Vite "${worker.id}")`,
    `          build:       ${worker.rootDir === "." ? "apps/reference" : worker.rootDir} with vite build; static assets only${worker.main ? `, plus ${worker.main}` : ", no Worker code is uploaded"}`,
    `          assets:      ${assets.notFoundHandling ?? "default"} fallback to index.html; ${assets.runWorkerFirst ? "a Worker runs first" : "no Worker runs before the assets"}`,
    `          bindings:    ${bindings.length === 0 ? "none" : bindings.join(", ")}`,
    `          workers.dev: ${worker.workersDev?.enabled === false ? "off" : "on"}; version preview URLs ${worker.workersDev?.previewsEnabled === true ? "on" : "off"}`,
    domain === ""
      ? `          domain:      off (detached); set ${REFERENCE_DOMAIN_VARIABLE} to turn it on`
      : `          domain:      ${domain} (Alchemy makes the DNS record and the certificate)`,
  ];
}

/** Which state store the stack asked for, from what the recorder saw. */
function describeState(state) {
  if (state?.local === true) {
    return "local: .alchemy/state on the machine that applies (service.yaml alchemy.stateStore.backend)";
  }
  const store = state?.store ?? {};
  if (store.workerName || store.domain) {
    return `the state store Worker ${store.workerName ?? "alchemy-state-store"}${store.domain ? ` on ${store.domain}` : ""} (service.yaml alchemy.stateStore)`;
  }
  return "the account's shared Alchemy state store";
}

/**
 * The plan as text for the person to read. Throws when the stack's production stage does not
 * evaluate or when a stage that must be refused is not.
 */
export function renderReferencePlan(evaluation) {
  const production = evaluation.stages.production;
  if (production?.ok !== true) {
    throw new Error(
      `the ${REFERENCE_STAGE} stage does not evaluate: ${production?.error ?? "no result"}`,
    );
  }
  const worker = production.workers[0];
  if (production.workers.length !== 1 || worker === undefined) {
    throw new Error(
      `the stack declares ${production.workers.length} Workers; it must declare one.`,
    );
  }
  const refused = Object.entries(evaluation.stages)
    .filter(([label]) => label !== "production")
    .map(([label, result]) => [STAGES[label], result]);
  for (const [stage, result] of refused) {
    if (result.ok) throw new Error(`the stack evaluates for stage ${stage}; it must refuse it.`);
  }
  const others = production.resources.map((resource) => `${resource.kind} "${resource.id}"`);
  return [
    "Reference site plan (offline: the stack run against recorders; no account, network or state was used)",
    "",
    `stack:  ${evaluation.name}`,
    `stage:  ${REFERENCE_STAGE} (the only stage; pr-<n> and every other stage are refused)`,
    `state:  ${describeState(evaluation.state)}, under this stack's own name`,
    "",
    ...describeWorker(worker),
    "",
    others.length === 0
      ? "Other resources: none. No D1 database, R2 bucket, KV namespace, queue, secret or Access application."
      : `Other resources: ${others.join(", ")}`,
    `Refused stages checked: ${refused.map(([stage]) => stage).join(", ")}`,
    "",
    "PLAN DONE: nothing was changed.",
  ].join("\n");
}

/**
 * What the stack file exports as `stackSettings`, read the way the guarded commands read it (the
 * module's export, with the recorders in place of Alchemy): `{ present, keys, value }`. `keys` is
 * there because JSON drops a key whose value is undefined, and `adoptWorker: undefined` is the point.
 */
export function readReferenceStackSettings() {
  const script = `
    const module = await import(process.env.BASELINE_CHECK_STACK_FILE);
    const settings = module.stackSettings;
    process.stdout.write(JSON.stringify({
      present: settings !== undefined,
      keys: settings ? Object.keys(settings) : [],
      value: settings ?? null,
    }));
  `;
  const run = spawnSync(
    process.execPath,
    ["--import", REGISTER, "--input-type=module", "-e", script],
    {
      cwd: `${root}apps/reference`,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        ...process.env,
        [REFERENCE_DOMAIN_VARIABLE]: "",
        ALCHEMY_DEV: "",
        BASELINE_CHECK_STACK_FILE: new URL(`file://${stackFile}`).href,
      },
    },
  );
  if (run.status !== 0) {
    throw new Error(
      `the reference stack's settings could not be read: ${run.stderr.split("\n")[0]}`,
    );
  }
  return JSON.parse(run.stdout);
}
