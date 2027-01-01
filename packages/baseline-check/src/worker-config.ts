import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { parseJsonc } from "./jsonc-text.ts";

/**
 * The stages the rules check: production (`prod`) and two pull request Previews. Two, so a name
 * that is fixed but happens to contain one Preview's stage is caught in the other.
 */
const STAGES = { production: "prod", preview: "pr-1", previewSecond: "pr-2" } as const;

/** The Preview stages the rules evaluate: every physical name in each must carry its own stage. */
export const EVALUATED_PREVIEW_STAGES = [STAGES.preview, STAGES.previewSecond] as const;

/** The ids the kit gives its Worker (alchemy.run.ts of an app, and of a headless service). */
const KIT_WORKER_IDS = ["Web", "Service"] as const;

/**
 * Values the stack reads from the environment before Alchemy exists. They are placeholders that
 * only let the program run: nothing is deployed or contacted.
 */
const EVALUATION_ENVIRONMENT = {
  CLOUDFLARE_WORKERS_SUBDOMAIN: "baseline-check",
  KIT_LOGIN_METHOD_ID: "00000000-0000-4000-8000-000000000001",
};

const CHILD = new URL("./stack-evaluator/evaluate-stack-child.mjs", import.meta.url).pathname;
const REGISTER = new URL("./stack-evaluator/register.mjs", import.meta.url).href;

type JsonRecord = Record<string, unknown>;

function recordOf(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

/**
 * What the child gets from the caller's environment: `PATH`, `HOME` and `TMPDIR` (the one this run
 * uses), nothing else. A stack runs app code (infra/app.ts) with recorders for Alchemy; it needs no
 * credential, and a `CLOUDFLARE_API_TOKEN` or `ALCHEMY_*` variable in the caller's shell must not
 * reach it.
 */
export function evaluationBaseEnvironment(
  environment: Record<string, string | undefined> = process.env,
): Record<string, string> {
  const base: Record<string, string> = {};
  for (const name of ["PATH", "HOME"]) {
    const value = environment[name];
    if (value !== undefined) base[name] = value;
  }
  base.TMPDIR = environment.TMPDIR ?? tmpdir();
  return base;
}

/** The outcome of evaluating `alchemy.run.ts` for production and a Preview. */
export type StackEvaluation =
  | {
      readonly ok: true;
      readonly production: JsonRecord;
      readonly preview: JsonRecord;
      readonly previewSecond: JsonRecord;
    }
  | { readonly ok: false; readonly error: string };

/**
 * Runs the app's `alchemy.run.ts` program for the production stage and a Preview stage with the
 * Alchemy and Cloudflare resource constructors replaced by recorders (src/stack-evaluator), and
 * normalises the Worker each stage declares to the shape the rules read. Runs in a child Node
 * (Node 22.18 or newer, for type stripping) so a failing stack cannot take the checker down. No
 * account, network or Alchemy state is involved.
 */
export function evaluateStack(stackFile: string): StackEvaluation {
  const run = spawnSync(process.execPath, ["--import", REGISTER, CHILD], {
    cwd: dirname(stackFile),
    encoding: "utf8",
    timeout: 60_000,
    env: {
      ...evaluationBaseEnvironment(),
      ...EVALUATION_ENVIRONMENT,
      BASELINE_CHECK_STACK_FILE: stackFile,
      BASELINE_CHECK_STAGES: JSON.stringify(STAGES),
    },
  });
  if (run.status !== 0) {
    const lines = (run.stderr || run.error?.message || "unknown error").split("\n");
    // The thrown error's own line ("Error: ..."), not the source line Node prints above it.
    const detail =
      lines.find((line) => /^[A-Za-z]*Error: /.test(line)) ??
      lines.find((line) => /error/i.test(line));
    return { ok: false, error: (detail ?? "unknown error").trim() };
  }
  let parsed: JsonRecord | undefined;
  try {
    parsed = recordOf(JSON.parse(run.stdout));
  } catch {
    return { ok: false, error: "the stack could not be evaluated" };
  }
  const stages = recordOf(parsed?.stages) ?? {};
  const normalised: Record<string, JsonRecord> = {};
  for (const label of Object.keys(STAGES)) {
    const stage = recordOf(stages[label]);
    if (stage?.ok !== true) {
      const reason = typeof stage?.error === "string" ? stage.error : "no result";
      return { ok: false, error: `the ${label} stage does not evaluate: ${reason}` };
    }
    const workers = (Array.isArray(stage.workers) ? stage.workers : [])
      .map(recordOf)
      .filter((item): item is JsonRecord => item !== undefined);
    // Only one Worker may carry a kit id. Alchemy registers the kit's Worker first and hands a later
    // declaration with the same id the kit's Worker back, dropping its props: the kit's Worker is
    // what deploys, but the first one recorded here would be the other.
    const kitWorkers = workers.filter((candidate) =>
      KIT_WORKER_IDS.some((id) => candidate.id === id),
    );
    if (kitWorkers.length > 1) {
      return {
        ok: false,
        error: `the ${label} stage declares ${kitWorkers.length} Workers with a kit id (${KIT_WORKER_IDS.join(" or ")}); only the kit's Worker may carry one, so name the others differently`,
      };
    }
    // The kit's own Worker, by id. An extra Worker from infra/app.ts is recorded before it (that
    // file runs inside the Worker's program), so the first one recorded is not the kit's.
    const worker =
      KIT_WORKER_IDS.map((id) => workers.find((candidate) => candidate.id === id)).find(Boolean) ??
      (workers.length === 1 ? workers[0] : undefined);
    if (worker === undefined) {
      return {
        ok: false,
        error: `the ${label} stage declares no Worker with id Web (Cloudflare.Website.Vite)`,
      };
    }
    // Every other Worker is judged by its name like any resource the stack declares.
    const otherWorkers = workers
      .filter((candidate) => candidate !== worker)
      .map((candidate) => ({
        family: "Worker",
        kind: "Worker",
        id: candidate.id,
        name: candidate.name,
      }));
    try {
      normalised[label] = {
        ...normaliseStackWorker(worker, dirname(stackFile), [
          ...(Array.isArray(stage.resources)
            ? stage.resources.filter((item): item is JsonRecord => recordOf(item) !== undefined)
            : []),
          ...otherWorkers,
        ]),
        // Each extra Worker's own bindings, normalised like the kit Worker's, so the rules judge
        // what it binds (D1, R2, KV, Queues, Durable Objects) as well as its name.
        extraWorkers: workers
          .filter((candidate) => candidate !== worker)
          .map((candidate) => normaliseStackWorker(candidate, dirname(stackFile), [])),
      };
    } catch (error) {
      // A binding the checker cannot classify: refused, naming it, never skipped.
      const reason = error instanceof Error ? error.message : String(error);
      return {
        ok: false,
        error: `the ${label} stage binds something the checker cannot judge: ${reason}`,
      };
    }
  }
  const { production, preview, previewSecond } = normalised;
  return production && preview && previewSecond
    ? { ok: true, production, preview, previewSecond }
    : { ok: false, error: "the stack declares no Worker" };
}

/** The address the evaluation adds when service.yaml lists nobody (src/stack-evaluator/hooks.mjs). */
const PLACEHOLDER_ADDRESS = "baseline-check@example.invalid";

/** APP_ROLES as the app wrote it: without the address the evaluation added for an empty list. */
function withoutPlaceholder(value: unknown): unknown {
  if (typeof value !== "string" || !value.includes(PLACEHOLDER_ADDRESS)) return value;
  try {
    const parsed = recordOf(JSON.parse(value));
    if (parsed === undefined || !Array.isArray(parsed.adminEmails)) return value;
    const { adminEmails, ...rest } = parsed;
    const remaining = adminEmails.filter((address) => address !== PLACEHOLDER_ADDRESS);
    return JSON.stringify(remaining.length === 0 ? rest : { ...rest, adminEmails: remaining });
  } catch {
    return value;
  }
}

/**
 * Converts the Worker one stage declared to the normalised shape the rules read (see
 * {@link WorkerConfigSnapshot}). `main` is relative to the folder holding `service.yaml` (the
 * stack's folder). Text and JSON bindings become `vars`; D1, R2, KV and Queue stand-ins become the
 * binding lists; `declared` lists every resource the stage created, bound or not.
 */
export function normaliseStackWorker(
  worker: JsonRecord,
  stackDirectory: string,
  declared: readonly JsonRecord[] = [],
): JsonRecord {
  const env = recordOf(worker.env) ?? {};
  const vars: JsonRecord = {};
  const databases: JsonRecord[] = [];
  const buckets: JsonRecord[] = [];
  const namespaces: JsonRecord[] = [];
  const producers: JsonRecord[] = [];
  const durableObjects: JsonRecord[] = [];
  const secrets: string[] = [];
  for (const [binding, value] of Object.entries(env)) {
    const entry = recordOf(value);
    if (entry === undefined) {
      // Only a text value a test or an older evaluation wrote straight into env.
      vars[binding] = value;
      continue;
    }
    if (entry.secret === true) {
      // A Redacted value: bound as secret_text, never read. It is not a variable.
      secrets.push(binding);
      continue;
    }
    if (Object.hasOwn(entry, "data")) {
      // Plain data: text, numbers, booleans, null, arrays and plain objects of these. Never a resource.
      vars[binding] = binding === "APP_ROLES" ? withoutPlaceholder(entry.data) : entry.data;
      continue;
    }
    const name = typeof entry.name === "string" ? entry.name : undefined;
    // A ref to a resource another stack owns (`Resource.ref(id, { stack, stage })`): judged against
    // service.yaml `alchemy.external` (BL-602). It has no name of its own here.
    const external =
      entry.ref === true
        ? {
            external: true,
            owner: typeof entry.stack === "string" ? entry.stack : undefined,
            stage: typeof entry.stage === "string" ? entry.stage : undefined,
          }
        : {};
    const refId = `ref:${String(entry.stack)}/${String(entry.stage)}/${String(entry.id)}`;
    switch (entry.resource) {
      case "Database":
        databases.push({
          binding,
          database_name: name,
          database_id: entry.ref === true ? refId : `database:${name ?? ""}`,
          ...external,
        });
        break;
      case "Bucket":
        buckets.push({ binding, bucket_name: name, ...external });
        break;
      case "Namespace":
        // Named by title, so a namespace titled for each stage differs between stages and a fixed
        // title is the same namespace in both.
        namespaces.push({
          binding,
          id: entry.ref === true ? refId : `namespace:${name ?? String(entry.id)}`,
          title: name,
          ...external,
        });
        break;
      case "Queue":
        producers.push({ binding, queue: name, ...external });
        break;
      case "DurableObject":
        // `worker` is the script the class lives in; none means this Worker's own class, which the
        // stage creates for itself.
        durableObjects.push({
          binding,
          worker: typeof entry.scriptName === "string" ? entry.scriptName : undefined,
          class_name: typeof entry.className === "string" ? entry.className : undefined,
        });
        break;
      case "Index":
      case "Connection":
      case "Worker":
        // Judged by name through `declared` (BL-704, BL-709), not as a binding list.
        break;
      default:
        throw new Error(
          `binding ${binding} is a ${String(entry.resource)} the checker cannot classify`,
        );
    }
  }
  const rootDirectory = typeof worker.rootDir === "string" ? worker.rootDir : ".";
  const main = typeof worker.main === "string" ? worker.main : undefined;
  const assets = recordOf(worker.assets);
  return {
    name: worker.name,
    main:
      main === undefined
        ? undefined
        : relative(stackDirectory, resolve(stackDirectory, join(rootDirectory, main)))
            .split(sep)
            .join("/"),
    compatibility_date: worker.compatibilityDate,
    observability: worker.observability,
    assets: assets && {
      not_found_handling: assets.notFoundHandling,
      run_worker_first: assets.runWorkerFirst,
      directory: assets.directory,
    },
    vars,
    bindsAccessAudience: worker.bindsAccessAudience === true,
    secrets,
    d1_databases: databases,
    r2_buckets: buckets,
    kv_namespaces: namespaces,
    queues: { producers },
    services: [],
    durable_objects: durableObjects,
    declared: declared.map((resource) => ({
      family: resource.family,
      kind: resource.kind,
      id: resource.id,
      name: resource.name,
      ...(typeof resource.removalPolicy === "string"
        ? { removalPolicy: resource.removalPolicy }
        : {}),
    })),
  };
}

/**
 * Reads a `wrangler.jsonc` of an app that has not migrated yet. Its `previews` block is already
 * the Preview mode in the normalised shape.
 */
export function readLegacyWranglerConfig(text: string): JsonRecord | undefined {
  return recordOf(parseJsonc(text));
}
