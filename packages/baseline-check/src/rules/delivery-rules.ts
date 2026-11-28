import { parse as parseYaml } from "yaml";
import type { BaselineProject, StaticRule } from "../baseline-check-types.ts";
import { lineOfMatch } from "../jsonc-text.ts";
import { finding } from "./rule-helpers.ts";
import { readPackageScripts } from "./worker-rules.ts";

/** The `cf` release of baseline 0.4.0; apps take it from the workspace catalog (BL-702). */
export const BASELINE_CF_PIN = "1.0.0-beta.28";

/**
 * Repo-relative path of the declared Workers Builds configuration (BL-706): `{ workers: [{ worker,
 * app, previews, pathIncludes, deployScript?, previewScript? }] }`, applied by the repo's
 * `builds:apply` (an operator action). Builds call the app's own scripts, never cf or Wrangler directly.
 */
const BUILDS_FILE = "infra/builds/workers.json";

/** Files that stay out of Git (BL-705), each with the ignore patterns that cover it. */
const GITIGNORED_STATE: readonly (readonly [string, readonly string[]])[] = [
  [".cloudflare/", [".cloudflare"]],
  [".alchemy/", [".alchemy"]],
  [".dev.vars", [".dev.vars", ".dev.vars*", ".dev.vars.*"]],
  [".env", [".env", ".env*", ".env.*"]],
];

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function listOf(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => recordOf(item) !== undefined)
    : [];
}

function packageJsonPaths(project: BaselineProject): readonly string[] {
  return [...new Set([project.configRoot, project.appDir])].map((directory) =>
    project.relativePath(`${directory}/package.json`),
  );
}

function readPackageJson(project: BaselineProject, path: string): Record<string, unknown> {
  try {
    return recordOf(JSON.parse(project.readFile(path) ?? "{}")) ?? {};
  } catch {
    return {};
  }
}

/** BL-701: the Worker is configured by cloudflare.config.ts and Wrangler is gone. */
const cloudflareConfigOnly: StaticRule = {
  id: "BL-701",
  title:
    "The Worker is configured by cloudflare.config.ts; no wrangler.jsonc, wrangler.toml, or wrangler script or dependency",
  check(project) {
    const found = [];
    const config = project.workerConfig;
    if (config.source === "missing") {
      found.push(
        finding(
          "BL-701",
          "error",
          config.path,
          "There is no cloudflare.config.ts.",
          "Run `pnpm exec cf migrate` in the Worker's folder and resolve every TODO(@cloudflare) it leaves (docs/delivery.md).",
        ),
      );
    } else if (config.source === "wrangler.jsonc") {
      found.push(
        finding(
          "BL-701",
          "error",
          config.path,
          "The Worker is still configured by wrangler.jsonc.",
          "Run `pnpm exec cf migrate --dry-run`, then `pnpm exec cf migrate`, resolve every TODO(@cloudflare) and delete wrangler.jsonc.",
        ),
      );
    } else if (config.loadError !== undefined) {
      found.push(
        finding(
          "BL-701",
          "error",
          config.path,
          `cloudflare.config.ts cannot be evaluated: ${config.loadError}`,
          "Resolve every TODO(@cloudflare) from `cf migrate`, remove its top-level `throw`, and make sure Node is 22.18 or newer with the project installed.",
        ),
      );
    }
    for (const directory of new Set([project.configRoot, project.appDir])) {
      for (const name of ["wrangler.jsonc", "wrangler.json", "wrangler.toml"]) {
        const path = project.relativePath(`${directory}/${name}`);
        if (project.readFile(path) !== undefined && path !== config.path) {
          found.push(
            finding(
              "BL-701",
              "error",
              path,
              `${name} is still in the repository.`,
              "Delete it after `cf migrate`; cloudflare.config.ts replaces it.",
            ),
          );
        }
      }
    }
    for (const path of packageJsonPaths(project)) {
      const text = project.readFile(path);
      if (text === undefined) continue;
      const parsed = readPackageJson(project, path);
      const usesWrangler = [
        ...Object.values(recordOf(parsed.scripts) ?? {}).map(String),
        ...Object.keys(recordOf(parsed.dependencies) ?? {}),
        ...Object.keys(recordOf(parsed.devDependencies) ?? {}),
      ].some((entry) => /\bwrangler\b/.test(entry));
      if (usesWrangler) {
        found.push(
          finding(
            "BL-701",
            "error",
            path,
            "package.json still has a wrangler script or dependency.",
            "Replace it with `cf dev`, `cf build`, `cf deploy` or `cf previews deploy`, and remove the `wrangler` dependency.",
            lineOfMatch(text, /wrangler/),
          ),
        );
      }
    }
    return found;
  },
};

function catalogEntry(project: BaselineProject, name: string): unknown {
  for (const directory of [project.configRoot, project.repoRoot]) {
    const text = project.readFile(project.relativePath(`${directory}/pnpm-workspace.yaml`));
    if (text === undefined) continue;
    try {
      return recordOf(recordOf(parseYaml(text))?.catalog)?.[name];
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** BL-702: `cf` comes from the workspace catalog at the baseline's pin. */
const cfFromCatalog: StaticRule = {
  id: "BL-702",
  title: `cf comes from the workspace catalog (catalog:) at the baseline's pin ${BASELINE_CF_PIN}`,
  check(project) {
    const found = [];
    const pin = catalogEntry(project, "cf");
    if (pin !== BASELINE_CF_PIN) {
      found.push(
        finding(
          "BL-702",
          "error",
          "pnpm-workspace.yaml",
          `Catalog pins cf to ${typeof pin === "string" ? pin : "nothing"}, expected ${BASELINE_CF_PIN}.`,
          `Set \`cf: ${BASELINE_CF_PIN}\` in the pnpm-workspace.yaml catalog.`,
        ),
      );
    }
    let declared = false;
    for (const path of packageJsonPaths(project)) {
      const parsed = readPackageJson(project, path);
      for (const section of ["dependencies", "devDependencies"]) {
        const version = recordOf(parsed[section])?.cf;
        if (version === undefined) continue;
        declared = true;
        if (version !== "catalog:") {
          found.push(
            finding(
              "BL-702",
              "error",
              path,
              `cf is ${JSON.stringify(version)}, not "catalog:".`,
              'Use `"cf": "catalog:"` so the version follows the workspace pin.',
              lineOfMatch(project.readFile(path) ?? "", /"cf"/),
            ),
          );
        }
      }
    }
    if (!declared) {
      found.push(
        finding(
          "BL-702",
          "error",
          project.relativePath(`${project.appDir}/package.json`),
          "No package.json declares cf.",
          'Add `"cf": "catalog:"` to the Worker package\'s devDependencies.',
        ),
      );
    }
    return found;
  },
};

/** BL-703: the delivery scripts exist and run cf. */
const deliveryScripts: StaticRule = {
  id: "BL-703",
  title:
    "Scripts dev (cf dev), build (cf build), deploy (cf deploy, or the kit's guided deploy), preview:deploy (cf previews deploy) and, for web apps, preview:verify exist",
  check(project) {
    const scripts = readPackageScripts(project);
    const wanted: readonly (readonly [string, RegExp, string])[] = [
      ["dev", /\bcf\s+dev\b/, "cf dev"],
      ["build", /\bcf\s+build\b/, "cf build"],
      // The kit's `deploy` runs the guided path (vp run infra:deploy → tooling/kit/deploy.mjs),
      // which runs `cf deploy` after the stack; an app without the guided path runs `cf deploy`.
      ["deploy", /\bcf\s+deploy\b|\binfra:deploy\b|\bdeploy\.mjs\b/, "cf deploy"],
      ["preview:deploy", /\bcf\s+previews\s+deploy\b/, "cf previews deploy"],
      ...(project.kind === "web"
        ? ([["preview:verify", /\bpreview-verify\b/, "preview-verify"]] as const)
        : []),
    ];
    const file = project.relativePath(`${project.configRoot}/package.json`);
    const found = [];
    for (const [name, pattern, command] of wanted) {
      const script = scripts[name];
      if (script === undefined) {
        found.push(
          finding(
            "BL-703",
            "error",
            file,
            `Script "${name}" is missing.`,
            `Add \`"${name}"\` running \`${command}\` (see the kit's package.json).`,
          ),
        );
      } else if (!pattern.test(script)) {
        found.push(
          finding(
            "BL-703",
            "error",
            file,
            `Script "${name}" does not run ${command}: ${script}`,
            `Make "${name}" run \`${command}\`.`,
          ),
        );
      }
    }
    return found;
  },
};

interface IdentifiedResource {
  readonly kind: string;
  readonly identity: string;
}

/** The ids and names of the resources a configuration binds, to compare production with Preview. */
function resourceIdentities(scope: Record<string, unknown> | undefined): IdentifiedResource[] {
  const identities: IdentifiedResource[] = [];
  const add = (kind: string, value: unknown) => {
    if (typeof value === "string" && value !== "") identities.push({ kind, identity: value });
  };
  for (const database of listOf(scope?.d1_databases)) {
    add("D1 database id", database.database_id);
    add("D1 database", database.database_name);
  }
  for (const bucket of listOf(scope?.r2_buckets)) add("R2 bucket", bucket.bucket_name);
  for (const namespace of listOf(scope?.kv_namespaces)) add("KV namespace id", namespace.id);
  for (const producer of listOf(recordOf(scope?.queues)?.producers)) add("Queue", producer.queue);
  return identities;
}

/** BL-704: the Preview mode binds only preview resources and sets APP_ENV=preview. */
const previewIsolated: StaticRule = {
  id: "BL-704",
  title:
    "The Preview mode binds only preview resources (no production database, bucket or namespace) and sets APP_ENV=preview",
  check(project) {
    const config = project.workerConfig;
    const production = config.data;
    const preview = recordOf(production?.previews);
    if (production === undefined) return [];
    const found = [];
    const text = config.text ?? "";
    if (preview === undefined) {
      return [
        finding(
          "BL-704",
          "error",
          config.path,
          "The configuration has no Preview mode.",
          "Branch on `ctx.isPreview` in cloudflare.config.ts and give the Preview its own resources and APP_ENV=preview.",
        ),
      ];
    }
    const previewEnv = recordOf(preview.vars)?.APP_ENV;
    if (previewEnv !== "preview") {
      found.push(
        finding(
          "BL-704",
          "error",
          config.path,
          `The Preview mode sets APP_ENV to ${JSON.stringify(previewEnv ?? null)}.`,
          'Set APP_ENV to "preview" when `ctx.isPreview` is true.',
          lineOfMatch(text, /APP_ENV/),
        ),
      );
    }
    const productionResources = resourceIdentities(production);
    for (const resource of resourceIdentities(preview)) {
      const shared = productionResources.some(
        (candidate) => candidate.kind === resource.kind && candidate.identity === resource.identity,
      );
      if (shared || (resource.kind === "D1 database" && /production/.test(resource.identity))) {
        found.push(
          finding(
            "BL-704",
            "error",
            config.path,
            `The Preview mode binds the production ${resource.kind} "${resource.identity}".`,
            "Give the Preview its own database, bucket, namespace or queue (declared in the Alchemy stack) and bind that when `ctx.isPreview` is true.",
            lineOfMatch(text, new RegExp(resource.identity.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))),
          ),
        );
      }
    }
    if (recordOf(production.vars)?.PREVIEW_AGENT_CLIENT_ID !== undefined) {
      found.push(
        finding(
          "BL-704",
          "error",
          config.path,
          "The production mode sets PREVIEW_AGENT_CLIENT_ID.",
          "Set PREVIEW_AGENT_CLIENT_ID and PREVIEW_AGENT_ROLE only when `ctx.isPreview` is true.",
          lineOfMatch(text, /PREVIEW_AGENT_CLIENT_ID/),
        ),
      );
    }
    return found;
  },
};

function ignorePatterns(project: BaselineProject): Set<string> {
  const patterns = new Set<string>();
  for (const directory of new Set([project.appDir, project.configRoot, project.repoRoot])) {
    const text = project.readFile(project.relativePath(`${directory}/.gitignore`));
    for (const line of (text ?? "").split("\n")) {
      const pattern = line
        .trim()
        .replace(/^\*\*\//, "")
        .replace(/^\//, "")
        .replace(/\/$/, "");
      if (pattern !== "" && !pattern.startsWith("#") && !pattern.startsWith("!")) {
        patterns.add(pattern);
      }
    }
  }
  return patterns;
}

/** BL-705: local state and secret files are gitignored. */
const stateGitignored: StaticRule = {
  id: "BL-705",
  title: ".cloudflare/, .alchemy/, .dev.vars and .env are gitignored",
  check(project) {
    const patterns = ignorePatterns(project);
    return GITIGNORED_STATE.filter(
      ([, accepted]) => !accepted.some((name) => patterns.has(name)),
    ).map(([entry]) =>
      finding(
        "BL-705",
        "error",
        project.relativePath(`${project.configRoot}/.gitignore`),
        `${entry} is not gitignored.`,
        `Add \`${entry}\` to .gitignore and run \`git check-ignore -v ${entry}\` before the first commit.`,
      ),
    );
  },
};

/** BL-706: the app's Workers Builds configuration is declared in the repo's builds file. */
const buildsTriggerDeclared: StaticRule = {
  id: "BL-706",
  title:
    "The app declares its Workers Builds configuration (watch paths, Previews on, the app's build, deploy and preview:deploy scripts) in the repo's builds file",
  manualGuidance(project) {
    return project.readFile(BUILDS_FILE) === undefined
      ? `This repository declares no ${BUILDS_FILE}. Check in the Workers Builds settings (or the repository that owns the app's builds) that the Worker watches the app's folder, has Previews on, and runs the app's \`build\`, \`deploy\` and \`preview:deploy\` scripts.`
      : undefined;
  },
  check(project) {
    const text = project.readFile(BUILDS_FILE);
    if (text === undefined) return [];
    const problem = (message: string) =>
      finding(
        "BL-706",
        "error",
        BUILDS_FILE,
        message,
        "Declare the app's Worker in the builds file and apply it with the repo's builds:apply (an operator action).",
      );
    let workers: Record<string, unknown>[];
    try {
      workers = listOf(recordOf(JSON.parse(text))?.workers);
    } catch {
      return [problem(`${BUILDS_FILE} is not valid JSON.`)];
    }
    const name = project.workerConfig.data?.name;
    const appPath = project.relativePath(project.appDir);
    const entry =
      workers.find((worker) => worker["worker"] === name) ??
      workers.find((worker) => worker["app"] === appPath);
    if (entry === undefined) {
      return [problem(`${BUILDS_FILE} declares no Worker "${String(name)}" for ${appPath}.`)];
    }
    const found = [];
    if (entry["previews"] !== true)
      found.push(problem(`${BUILDS_FILE}: Previews are not on for "${String(name)}".`));
    const includes = Array.isArray(entry["pathIncludes"]) ? entry["pathIncludes"] : [];
    if (!includes.some((path) => typeof path === "string" && path.startsWith(`${appPath}/`))) {
      found.push(problem(`${BUILDS_FILE}: "${String(name)}" does not watch ${appPath}/.`));
    }
    const scripts = readPackageScripts(project);
    const needed = [
      "build",
      typeof entry["deployScript"] === "string" ? entry["deployScript"] : "deploy",
      typeof entry["previewScript"] === "string" ? entry["previewScript"] : "preview:deploy",
    ];
    for (const script of needed) {
      if (scripts[script] === undefined) {
        found.push(
          problem(
            `${BUILDS_FILE}: "${String(name)}" runs the app script "${script}", which ${appPath}/package.json does not define.`,
          ),
        );
      }
    }
    return found;
  },
};

/** Whether `service.yaml` claims baseline 0.5.0 or newer (`baseline.version`, major.minor only). */
function claimsBaselineAtLeast050(project: BaselineProject): boolean {
  const version = project.serviceYaml.data?.baseline?.version;
  const match = typeof version === "string" ? /^(\d+)\.(\d+)/.exec(version) : null;
  if (match === null) return false;
  const major = Number(match[1]);
  return major > 0 || Number(match[2]) >= 5;
}

/**
 * BL-707: a Preview binds its own Durable Object namespaces. The Preview mode must not carry a
 * `bindings.durableObject` binding to this Worker's own name, because it always sets `script_name`
 * and Cloudflare resolves that to production's namespace. Judged on the evaluated Preview
 * configuration, so `ownDurableObject` (which returns the raw binding there) passes. An error for
 * apps that claim baseline 0.5.0 or newer, a warning for older claims.
 */
const previewOwnsDurableObjects: StaticRule = {
  id: "BL-707",
  title:
    "A Preview binds its own Durable Object namespaces: same-Worker classes use ownDurableObject (@secretcity/app-worker/preview-bindings), never bindings.durableObject with the Worker's own name",
  check(project) {
    const config = project.workerConfig;
    const ownName = config.data?.name;
    const preview = recordOf(config.data?.previews);
    if (typeof ownName !== "string" || preview === undefined) return [];
    const severity = claimsBaselineAtLeast050(project) ? "error" : "warn";
    return listOf(preview.durable_objects)
      .filter((binding) => binding.worker === ownName)
      .map((binding) =>
        finding(
          "BL-707",
          severity,
          config.path,
          `The Preview binds ${String(binding.binding)} to its own Durable Object class ${String(binding.class_name)} through bindings.durableObject, which resolves to production's namespace.`,
          `Bind it with \`ownDurableObject(ctx, "${ownName}", "${String(binding.class_name)}")\` from "@secretcity/app-worker/preview-bindings" so the Preview gets its own namespace.`,
          lineOfMatch(config.text ?? "", new RegExp(`\\b${String(binding.binding)}\\b`)),
        ),
      );
  },
};

/** The delivery rules, BL-701 to BL-707. */
export const deliveryRules: readonly StaticRule[] = [
  cloudflareConfigOnly,
  cfFromCatalog,
  deliveryScripts,
  previewIsolated,
  stateGitignored,
  buildsTriggerDeclared,
  previewOwnsDurableObjects,
];
