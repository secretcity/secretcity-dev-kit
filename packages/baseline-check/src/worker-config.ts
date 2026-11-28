import { spawnSync } from "node:child_process";
import { dirname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseJsonc } from "./jsonc-text.ts";

/** The two configuration modes the rules check: production, and the Preview (`ctx.isPreview`). */
const EVALUATION_CONTEXTS = {
  production: { mode: "production", isPreview: false },
  preview: { mode: "production", isPreview: true },
} as const;

/** Runs in a child Node so type stripping and `cf/config` resolution match what `cf` does. */
const EVALUATOR_SOURCE = `
const [file] = process.argv.slice(1);
const contexts = JSON.parse(process.env.BASELINE_CHECK_CONTEXTS);
const module = await import(file);
const config = module.default;
const resolved = {};
for (const [name, context] of Object.entries(contexts)) {
  resolved[name] = typeof config === "function" ? await config(context) : config;
}
process.stdout.write(JSON.stringify(resolved));
`;

type JsonRecord = Record<string, unknown>;

function recordOf(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

/** The outcome of evaluating `cloudflare.config.ts` for both modes. */
export type CloudflareConfigEvaluation =
  | { readonly ok: true; readonly production: JsonRecord; readonly preview: JsonRecord }
  | { readonly ok: false; readonly error: string };

/**
 * Imports `cloudflare.config.ts` with Node's type stripping (Node 22.18 or newer) and calls its
 * default export (an object, or a `(ctx) => config` function) for the production mode and the
 * Preview mode. Runs in a child process so a failing config cannot take the checker down.
 */
export function evaluateCloudflareConfig(configFile: string): CloudflareConfigEvaluation {
  const run = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", EVALUATOR_SOURCE, pathToFileURL(configFile).href],
    {
      cwd: dirname(configFile),
      encoding: "utf8",
      timeout: 30_000,
      env: { ...process.env, BASELINE_CHECK_CONTEXTS: JSON.stringify(EVALUATION_CONTEXTS) },
    },
  );
  if (run.status !== 0) {
    const detail = (run.stderr || run.error?.message || "unknown error")
      .split("\n")
      .find((line) => /error/i.test(line));
    return { ok: false, error: (detail ?? "unknown error").trim() };
  }
  try {
    const parsed = recordOf(JSON.parse(run.stdout));
    const production = recordOf(parsed?.production);
    const preview = recordOf(parsed?.preview);
    return production && preview
      ? { ok: true, production, preview }
      : { ok: false, error: "the default export is not a configuration object" };
  } catch {
    return { ok: false, error: "the default export is not JSON-serialisable" };
  }
}

/**
 * Converts a resolved `cloudflare.config.ts` configuration to the normalised shape the rules read
 * (see {@link WorkerConfigSnapshot}). `main` is made relative to `configRoot`.
 */
export function normaliseCloudflareConfig(
  resolved: JsonRecord,
  configDirectory: string,
  configRoot: string,
): JsonRecord {
  const worker = recordOf(resolved.worker) ?? {};
  const env = recordOf(worker.env) ?? {};
  const vars: JsonRecord = {};
  const databases: JsonRecord[] = [];
  const buckets: JsonRecord[] = [];
  const namespaces: JsonRecord[] = [];
  const producers: JsonRecord[] = [];
  const services: JsonRecord[] = [];
  const durableObjects: JsonRecord[] = [];
  for (const [binding, value] of Object.entries(env)) {
    const entry = recordOf(value);
    switch (entry?.type) {
      case "text":
      case "json":
        vars[binding] = entry.value;
        break;
      case "d1":
        databases.push({ binding, database_name: entry.name, database_id: entry.id });
        break;
      case "r2":
        buckets.push({ binding, bucket_name: entry.name });
        break;
      case "kv":
        namespaces.push({ binding, id: entry.id });
        break;
      case "queue":
        producers.push({ binding, queue: entry.name });
        break;
      case "worker":
        services.push({
          binding,
          service: entry.worker,
          entrypoint: entry.exportName,
          props: entry.props,
        });
        break;
      case "durable-object":
        durableObjects.push({ binding, worker: entry.worker, class_name: entry.exportName });
        break;
      default:
        break;
    }
  }
  const assets = recordOf(worker.assets);
  const entrypoint = typeof worker.entrypoint === "string" ? worker.entrypoint : undefined;
  return {
    name: worker.name,
    main:
      entrypoint === undefined
        ? undefined
        : relative(configRoot, resolve(configDirectory, entrypoint)).split(sep).join("/"),
    compatibility_date: worker.compatibilityDate,
    observability: worker.observability,
    assets: assets && {
      not_found_handling: assets.notFoundHandling,
      run_worker_first: assets.runWorkerFirst,
      directory: assets.directory,
    },
    vars,
    d1_databases: databases,
    r2_buckets: buckets,
    kv_namespaces: namespaces,
    queues: { producers },
    services,
    durable_objects: durableObjects,
  };
}

/**
 * Reads a `wrangler.jsonc` of an app that has not migrated yet. Its `previews` block is already
 * the Preview mode in the normalised shape.
 */
export function readLegacyWranglerConfig(text: string): JsonRecord | undefined {
  return recordOf(parseJsonc(text));
}
