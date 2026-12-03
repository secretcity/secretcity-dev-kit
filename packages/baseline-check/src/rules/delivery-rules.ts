import { parse as parseYaml } from "yaml";
import type { BaselineProject, StaticRule } from "../baseline-check-types.ts";
import { lineOfMatch } from "../jsonc-text.ts";
import { EVALUATED_PREVIEW_STAGES } from "../worker-config.ts";
import { blankComments, finding } from "./rule-helpers.ts";
import { readPackageScripts } from "./worker-rules.ts";

/** The `@alchemy.run/cloudflare` release of the baseline; apps take it from the workspace catalog (BL-702). */
export const BASELINE_CLOUDFLARE_PROVIDER_PIN = "2.0.0-beta.85";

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

/** BL-701: the stack declares the Worker; no cloudflare.config.ts, Wrangler or deployment record. */
const stackDeclaresWorker: StaticRule = {
  id: "BL-701",
  title:
    "The Worker is declared in alchemy.run.ts (Cloudflare.Website.Vite) and its Env is inferred from it; no cloudflare.config.ts, wrangler file, wrangler or cf script or dependency",
  check(project) {
    const found = [];
    const config = project.workerConfig;
    if (config.source === "missing") {
      found.push(
        finding(
          "BL-701",
          "error",
          config.path,
          "There is no alchemy.run.ts declaring the Worker.",
          "Declare the Worker in the Alchemy stack with Cloudflare.Website.Vite, as the kit's alchemy.run.ts does (docs/architecture.md).",
        ),
      );
    } else if (config.source === "wrangler.jsonc" || config.source === "cloudflare.config.ts") {
      found.push(
        finding(
          "BL-701",
          "error",
          config.path,
          `The Worker is still configured by ${config.source}.`,
          "Move the Worker into alchemy.run.ts with Cloudflare.Website.Vite (the align-app skill walks through it), then delete the old file.",
        ),
      );
    } else if (config.loadError !== undefined) {
      found.push(
        finding(
          "BL-701",
          "error",
          config.path,
          `alchemy.run.ts cannot be evaluated: ${config.loadError}`,
          "Make the stack's program run for the prod and a pr-<n> stage with no account (Node 22.18 or newer, project installed).",
        ),
      );
    } else if (config.text !== undefined) {
      const text = blankComments(config.text);
      const declaresWorker =
        project.kind === "web"
          ? /Cloudflare\.Website\.Vite\s*\(/.test(text)
          : /Cloudflare\.(?:Website\.Vite|Worker)\s*\(/.test(text);
      if (!declaresWorker) {
        found.push(
          finding(
            "BL-701",
            "error",
            config.path,
            project.kind === "web"
              ? "alchemy.run.ts does not declare the Worker with Cloudflare.Website.Vite."
              : "alchemy.run.ts does not declare the Worker with Cloudflare.Worker.",
            "Declare the Worker in the stack so Alchemy builds, uploads and binds it.",
          ),
        );
      }
      if (project.kind === "web" && !/Cloudflare\.InferEnv\s*</.test(text)) {
        found.push(
          finding(
            "BL-701",
            "error",
            config.path,
            "The Worker's Env type is not inferred from the stack.",
            "Export `type Env = Cloudflare.InferEnv<typeof web>` from alchemy.run.ts and import that type in the Worker, instead of a hand-written or generated one.",
          ),
        );
      }
    }
    for (const directory of new Set([project.configRoot, project.appDir])) {
      for (const name of [
        "cloudflare.config.ts",
        "deployment.json",
        "wrangler.jsonc",
        "wrangler.json",
        "wrangler.toml",
      ]) {
        const path = project.relativePath(`${directory}/${name}`);
        if (project.readFile(path) !== undefined && path !== config.path) {
          found.push(
            finding(
              "BL-701",
              "error",
              path,
              `${name} is still in the repository.`,
              "Delete it: the stack in alchemy.run.ts replaces it.",
            ),
          );
        }
      }
    }
    for (const path of packageJsonPaths(project)) {
      const text = project.readFile(path);
      if (text === undefined) continue;
      const parsed = readPackageJson(project, path);
      const usesOldTool = [
        ...Object.values(recordOf(parsed.scripts) ?? {}).map(String),
        ...Object.keys(recordOf(parsed.dependencies) ?? {}),
        ...Object.keys(recordOf(parsed.devDependencies) ?? {}),
      ].some((entry) =>
        /\bwrangler\b|(?:^|\s)cf\s+(?:dev|build|deploy|previews)\b|^cf$/.test(entry),
      );
      if (usesOldTool) {
        found.push(
          finding(
            "BL-701",
            "error",
            path,
            "package.json still has a wrangler or cf script or dependency.",
            "Replace it with the kit's scripts (`dev` runs alchemy dev, `deploy` runs alchemy deploy) and remove the dependency.",
            lineOfMatch(text, /wrangler|"cf"|\bcf\s/),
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

const PROVIDER = "@alchemy.run/cloudflare";

/** BL-702: the Cloudflare provider for Alchemy comes from the workspace catalog at the baseline's pin. */
const providerFromCatalog: StaticRule = {
  id: "BL-702",
  title: `${PROVIDER} comes from the workspace catalog (catalog:) at the baseline's pin ${BASELINE_CLOUDFLARE_PROVIDER_PIN}`,
  check(project) {
    const found = [];
    const pin = catalogEntry(project, PROVIDER);
    if (pin !== BASELINE_CLOUDFLARE_PROVIDER_PIN) {
      found.push(
        finding(
          "BL-702",
          "error",
          "pnpm-workspace.yaml",
          `Catalog pins ${PROVIDER} to ${typeof pin === "string" ? pin : "nothing"}, expected ${BASELINE_CLOUDFLARE_PROVIDER_PIN}.`,
          `Set \`"${PROVIDER}": ${BASELINE_CLOUDFLARE_PROVIDER_PIN}\` in the pnpm-workspace.yaml catalog.`,
        ),
      );
    }
    let declared = false;
    for (const path of packageJsonPaths(project)) {
      const parsed = readPackageJson(project, path);
      for (const section of ["dependencies", "devDependencies"]) {
        const version = recordOf(parsed[section])?.[PROVIDER];
        if (version === undefined) continue;
        declared = true;
        if (version !== "catalog:") {
          found.push(
            finding(
              "BL-702",
              "error",
              path,
              `${PROVIDER} is ${JSON.stringify(version)}, not "catalog:".`,
              `Use \`"${PROVIDER}": "catalog:"\` so the version follows the workspace pin.`,
              lineOfMatch(project.readFile(path) ?? "", /@alchemy\.run\/cloudflare/),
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
          project.relativePath(`${project.configRoot}/package.json`),
          `No package.json declares ${PROVIDER}.`,
          `Add \`"${PROVIDER}": "catalog:"\` to the devDependencies of the package that holds alchemy.run.ts.`,
        ),
      );
    }
    return found;
  },
};

/** BL-703: the delivery scripts exist and go through Alchemy. */
const deliveryScripts: StaticRule = {
  id: "BL-703",
  title:
    "Scripts dev (alchemy dev, through the kit's dev script), build, deploy (alchemy deploy, a person's command) and, for web apps, preview:verify exist",
  check(project) {
    const scripts = readPackageScripts(project);
    const wanted: readonly (readonly [string, RegExp, string])[] = [
      ["dev", /\balchemy\s+dev\b|\bdev\.mjs\b/, "alchemy dev (tooling/kit/dev.mjs)"],
      ["build", /\bvite\s+build\b|\bbuild\b/, "the Vite build"],
      [
        "deploy",
        /\balchemy\s+deploy\b|\binfra:(?:deploy|apply)\b|\bdeploy\.mjs\b|\binfra\.mjs\b/,
        "alchemy deploy (tooling/kit/deploy.mjs)",
      ],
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
            `Add "${name}" running ${command} (see the kit's package.json).`,
          ),
        );
      } else if (!pattern.test(script)) {
        found.push(
          finding(
            "BL-703",
            "error",
            file,
            `Script "${name}" does not run ${command}: ${script}`,
            `Make "${name}" run ${command}.`,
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

/**
 * A stage's kit Worker followed by every extra Worker the stack declares (infra/app.ts can add
 * them), each normalised the same way, so a rule judges what all of them bind.
 */
function workersOf(stage: Record<string, unknown> | undefined): Record<string, unknown>[] {
  return stage === undefined ? [] : [stage, ...listOf(stage.extraWorkers)];
}

/** The ids and names of the resources a stage's Workers bind, to compare production with a Preview. */
function resourceIdentities(stage: Record<string, unknown> | undefined): IdentifiedResource[] {
  const identities: IdentifiedResource[] = [];
  const add = (kind: string, value: unknown) => {
    if (typeof value === "string" && value !== "") identities.push({ kind, identity: value });
  };
  for (const scope of workersOf(stage)) {
    for (const database of listOf(scope.d1_databases)) {
      add("D1 database id", database.database_id);
      add("D1 database", database.database_name);
    }
    for (const bucket of listOf(scope.r2_buckets)) add("R2 bucket", bucket.bucket_name);
    for (const namespace of listOf(scope.kv_namespaces)) add("KV namespace id", namespace.id);
    for (const producer of listOf(recordOf(scope.queues)?.producers)) add("Queue", producer.queue);
  }
  return identities;
}

/** True when `stage` is a whole segment of `name`, between "-" delimiters or at either end. */
function carriesStage(name: string, stage: string): boolean {
  const escaped = stage.replace(/[.*+?^${}()|[\]\\]/g, (character) => `\\${character}`);
  return new RegExp(`(?:^|-)${escaped}(?:-|$)`).test(name);
}

/** BL-704: a Preview stage binds only resources named for it and sets APP_ENV=preview. */
const previewIsolated: StaticRule = {
  id: "BL-704",
  title:
    "Every physical name in a Preview stage carries the stage as a whole segment, a Preview binds no production resource, and it sets APP_ENV=preview",
  check(project) {
    const config = project.workerConfig;
    const production = config.data;
    const preview = recordOf(production?.previews);
    if (production === undefined || preview === undefined) return [];
    const found = [];
    const text = config.text ?? "";
    const previewEnv = recordOf(preview.vars)?.APP_ENV;
    if (previewEnv !== "preview") {
      found.push(
        finding(
          "BL-704",
          "error",
          config.path,
          `A Preview stage sets APP_ENV to ${JSON.stringify(previewEnv ?? null)}.`,
          'Bind APP_ENV as "preview" for a pr-<n> stage (the kit uses appEnvironmentFor from @secretcity/app-worker/stack-stage).',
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
            `A Preview stage binds the production ${resource.kind} "${resource.identity}".`,
            "Name every resource for the stage outside production (resourceNameFor in @secretcity/app-worker/stack-stage), so a Preview never shares one with production.",
            lineOfMatch(text, /name:|resourceName/),
          ),
        );
      }
    }
    // Every physical name the stage creates, bound or not, carries the stage as a whole segment
    // between "-" delimiters, so a Preview's destroy can only touch what is named for it and
    // `pr-1` never matches a name of `pr-12`. A resource with no name of its own takes Alchemy's
    // default, which carries the stage.
    const previewStages = recordOf(production.previewStages) ?? {
      [EVALUATED_PREVIEW_STAGES[0]]: preview,
    };
    for (const [stage, scope] of Object.entries(previewStages)) {
      const stageScope = recordOf(scope);
      if (stageScope === undefined) continue;
      const bound = (list: unknown, what: string, key: string) =>
        listOf(list)
          .filter((entry) => entry.external !== true && typeof entry[key] === "string")
          .map((entry) => ({ what, name: String(entry[key]) }));
      const named = [
        ...(typeof stageScope.name === "string" ? [{ what: "Worker", name: stageScope.name }] : []),
        // A resource a Worker binds is created when the Worker is, though the stack never yields it.
        // Every Worker of the stage counts, the extra ones too.
        ...workersOf(stageScope).flatMap((worker) => [
          ...bound(worker.d1_databases, "D1.Database", "database_name"),
          ...bound(worker.r2_buckets, "R2.Bucket", "bucket_name"),
          ...bound(worker.kv_namespaces, "KV.Namespace", "title"),
          ...bound(recordOf(worker.queues)?.producers, "Queue", "queue"),
        ]),
        ...listOf(stageScope.declared).flatMap((item) =>
          typeof item.name === "string"
            ? [
                {
                  what: kindLabel(item),
                  name: item.name,
                },
              ]
            : [],
        ),
      ];
      // A ref to another stack's resource names the stage it reads; a Preview must read its own stage
      // there, never production's (`ref(id, { stack, stage: "prod" })`). With no stage, Alchemy reads
      // the current one.
      for (const worker of workersOf(stageScope)) {
        const refs = [
          ...listOf(worker.d1_databases),
          ...listOf(worker.r2_buckets),
          ...listOf(worker.kv_namespaces),
          ...listOf(recordOf(worker.queues)?.producers),
        ].filter((entry) => entry.external === true);
        for (const entry of refs) {
          if (typeof entry.stage === "string" && !carriesStage(entry.stage, stage)) {
            found.push(
              finding(
                "BL-704",
                "error",
                config.path,
                `A Preview stage "${stage}" binds ${String(entry.binding)}, a ref to stack "${String(entry.owner)}" at stage "${entry.stage}", not its own stage.`,
                "Leave out the ref's stage, or give it the Preview's own stage, so a Preview never reads another stack's production resource.",
                lineOfMatch(text, new RegExp(`\\b${String(entry.binding)}\\b`)),
              ),
            );
          }
        }
      }
      const reported = new Set<string>();
      for (const { what, name } of named) {
        // The same resource can appear once declared and once bound.
        if (reported.has(name)) continue;
        if (!carriesStage(name, stage)) {
          reported.add(name);
          found.push(
            finding(
              "BL-704",
              "error",
              config.path,
              `A Preview stage creates ${what} "${name}", whose name does not carry the stage "${stage}" as a whole segment.`,
              "Name every resource for the stage outside production with resourceNameFor from @secretcity/app-worker/stack-stage (it adds -<stage>), so a Preview's destroy touches only what is named for it.",
              lineOfMatch(text, /name:|title:|resourceName/),
            ),
          );
        }
      }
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

/**
 * BL-706: the Access application is declared in the stack for production and never for a Preview,
 * and a Preview with no sign-in values binds an empty audience, so the Worker refuses every
 * request. Judged on the evaluated stages. Headless services that declare none are not judged.
 */
const accessApplication: StaticRule = {
  id: "BL-706",
  title:
    "Production declares exactly one Access application and a Preview declares no Access resource; a Preview with no sign-in values binds an empty audience (fail closed)",
  check(project) {
    const config = project.workerConfig;
    const production = config.data;
    const preview = recordOf(production?.previews);
    if (production === undefined || preview === undefined || project.kind !== "web") return [];
    const found = [];
    const accessResources = (scope: Record<string, unknown>) =>
      listOf(scope.declared).filter((item) => item.family === "Access");
    const applications = (scope: Record<string, unknown>) =>
      accessResources(scope).filter((item) => item.kind === "Application");
    const text = config.text ?? "";
    const productionAudience = recordOf(production.vars)?.ACCESS_AUD;
    if (applications(production).length > 1) {
      found.push(
        finding(
          "BL-706",
          "error",
          config.path,
          `The production stage declares ${applications(production).length} Access applications; the kit declares exactly one, from service.yaml access.`,
          "Remove the extra Access.Application (infra/app.ts may not add one); sign-in comes only from service.yaml access.",
          lineOfMatch(text, /Access\.Application/),
        ),
      );
    }
    for (const resource of accessResources(production)) {
      if (resource.kind === "Application") continue;
      found.push(
        finding(
          "BL-706",
          "error",
          config.path,
          `The production stage declares an Access resource (Access.${String(resource.kind)}) besides the kit's one application.`,
          "Remove it (infra/app.ts may not add Access resources): an identity provider, organisation setting or policy outside the application changes account-wide sign-in.",
          lineOfMatch(text, /Access\./),
        ),
      );
    }
    if (applications(production).length === 0) {
      found.push(
        finding(
          "BL-706",
          "error",
          config.path,
          "The production stage declares no Access application.",
          "Declare Cloudflare.Access.Application in the production branch of the stack and bind its aud as ACCESS_AUD, so the Worker never exists without sign-in.",
          lineOfMatch(text, /Access/),
        ),
      );
    } else if (typeof productionAudience !== "string" || productionAudience === "") {
      found.push(
        finding(
          "BL-706",
          "error",
          config.path,
          "The production stage declares an Access application but does not bind its audience as ACCESS_AUD.",
          "Bind `application.aud` as ACCESS_AUD in the Worker's env.",
          lineOfMatch(text, /ACCESS_AUD/),
        ),
      );
    }
    for (const resource of accessResources(preview)) {
      found.push(
        finding(
          "BL-706",
          "error",
          config.path,
          resource.kind === "Application"
            ? "A Preview stage declares an Access application."
            : `A Preview stage declares an Access resource (Access.${String(resource.kind)}).`,
          "Declare Access for production only; a Preview takes its sign-in values from the environment and fails closed while they are empty.",
          lineOfMatch(text, /Access\./),
        ),
      );
    }
    const previewAudience = recordOf(preview.vars)?.ACCESS_AUD;
    if (previewAudience !== "") {
      found.push(
        finding(
          "BL-706",
          "error",
          config.path,
          "A Preview stage with no sign-in values does not bind an empty ACCESS_AUD.",
          "Bind ACCESS_AUD from the environment (empty when unset) for a pr-<n> stage; the Worker refuses every request while it is empty.",
          lineOfMatch(text, /ACCESS_AUD/),
        ),
      );
    }
    return found;
  },
};

/**
 * BL-708: production never looks like a Preview (decision 0003, section 6). A Worker that binds
 * `APP_ENV=preview` or any `PREVIEW_*` value in production could map an Access service token to a
 * seeded Preview user there.
 */
const productionIsNotAPreview: StaticRule = {
  id: "BL-708",
  title: "The production stage binds no APP_ENV=preview and no PREVIEW_* value",
  check(project) {
    const config = project.workerConfig;
    const vars = recordOf(config.data?.vars);
    if (vars === undefined) return [];
    const secretNames = Array.isArray(config.data?.secrets)
      ? config.data.secrets.filter((name): name is string => typeof name === "string")
      : [];
    const text = config.text ?? "";
    const found = [];
    if (vars.APP_ENV === "preview") {
      found.push(
        finding(
          "BL-708",
          "error",
          config.path,
          'The production stage binds APP_ENV to "preview".',
          "Bind APP_ENV with appEnvironmentFor(kind) from @secretcity/app-worker/stack-stage: production for prod, preview only for a pr-<n> stage.",
          lineOfMatch(text, /APP_ENV/),
        ),
      );
    }
    const previewNames = [...Object.keys(vars), ...secretNames].filter((key) =>
      key.startsWith("PREVIEW_"),
    );
    for (const name of new Set(previewNames)) {
      found.push(
        finding(
          "BL-708",
          "error",
          config.path,
          `The production stage binds ${name}.`,
          "Bind every PREVIEW_* value for a pr-<n> stage only (spread it in under `preview`); production and local runs bind none.",
          lineOfMatch(text, new RegExp(name)),
        ),
      );
    }
    return found;
  },
};

/** The state store Worker's name when service.yaml does not set one (alchemy.stateStore.workerName). */
const DEFAULT_STATE_STORE_WORKER = "alchemy-state-store";

/**
 * BL-709: no resource of the stack takes a name reserved for the account's state store, or its
 * retained export bucket (decision 0003, section 3). Alchemy adopts a resource of the same name it
 * finds, so a later destroy of the stack would delete it. Judged on the names the evaluated stack
 * builds, in both stages.
 */
const reservedStateNames: StaticRule = {
  id: "BL-709",
  title:
    "No resource of the stack is named like the state store's Worker or its retained export bucket",
  check(project) {
    const config = project.workerConfig;
    const production = config.data;
    const preview = recordOf(production?.previews);
    if (production === undefined || preview === undefined) return [];
    const setting = recordOf(recordOf(project.serviceYaml.data?.alchemy)?.stateStore)?.workerName;
    const workers = new Set([
      DEFAULT_STATE_STORE_WORKER,
      ...(typeof setting === "string" && setting !== "" ? [setting] : []),
    ]);
    const reserved = new Set<string>();
    for (const worker of workers) {
      reserved.add(worker);
      reserved.add(`${worker.replaceAll("_", "-")}-exports`);
    }
    const text = config.text ?? "";
    const found = [];
    const seen = new Set<string>();
    const previewStages = Object.values(recordOf(production.previewStages) ?? {}).flatMap(
      (scope) => {
        const record = recordOf(scope);
        return record === undefined ? [] : [record];
      },
    );
    for (const scope of [production, preview, ...previewStages].flatMap(workersOf)) {
      const names: { what: string; name: unknown }[] = [
        { what: "Worker", name: scope.name },
        ...listOf(scope.declared).map((item) => ({
          what: kindLabel(item),
          name: item.name,
        })),
        ...listOf(scope.r2_buckets).map((bucket) => ({
          what: "an R2 bucket binding",
          name: bucket.bucket_name,
        })),
        ...listOf(scope.d1_databases).map((database) => ({
          what: "a D1 binding",
          name: database.database_name,
        })),
      ];
      for (const { what, name } of names) {
        if (typeof name !== "string" || !reserved.has(name) || seen.has(name)) {
          continue;
        }
        seen.add(name);
        found.push(
          finding(
            "BL-709",
            "error",
            config.path,
            `The stack names ${what} "${name}", which is reserved for the account's state store.`,
            "Choose another name: the state store's Worker and its export bucket belong to the account, and a stack destroy must never reach them.",
            lineOfMatch(text, /name:|title:/),
          ),
        );
      }
    }
    return found;
  },
};

/**
 * BL-710: no env file of the app sets NODE_ENV. Alchemy builds the Worker with NODE_ENV=production
 * in the build's environment, which Vite honours over a file; a NODE_ENV in `.env`,
 * `.env.production` and the like would decide the build mode wherever that is not so (a plain
 * `vp build`, another tool), and a development build of the Worker signs every request in as a
 * local admin (decision 0003, section 1).
 */
const noNodeEnvInEnvFiles: StaticRule = {
  id: "BL-710",
  title: "No .env* file of the app sets NODE_ENV",
  check(project) {
    const found = [];
    for (const directory of new Set([project.appDir, project.configRoot])) {
      const relative = project.relativePath(directory);
      for (const name of project.listDirectory(relative)) {
        if (!/^\.env(?:\..+)?$/.test(name)) continue;
        const path = relative === "" || relative === "." ? name : `${relative}/${name}`;
        const text = project.readFile(path);
        if (text === undefined) continue;
        const pattern = /^\s*(?:export\s+)?NODE_ENV\s*=/m;
        if (pattern.test(text)) {
          found.push(
            finding(
              "BL-710",
              "error",
              path,
              `${name} sets NODE_ENV.`,
              "Remove NODE_ENV from the file: Alchemy builds the Worker in production mode itself, and a file must not change the mode of any build.",
              lineOfMatch(text, pattern),
            ),
          );
        }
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
 * BL-707: a Preview binds its own Durable Object namespaces. A binding in a Preview stage that
 * names this Worker's own production name resolves to production's namespace. Same-Worker classes
 * are declared in the stack, which creates them for the stage. An error for apps that claim
 * baseline 0.5.0 or newer, a warning for older claims.
 */
const previewOwnsDurableObjects: StaticRule = {
  id: "BL-707",
  title:
    "A Preview's Durable Object classes are declared in the stack and so created for the stage; no Preview binding names the production Worker's namespace",
  check(project) {
    const config = project.workerConfig;
    const production = config.data;
    const preview = recordOf(production?.previews);
    if (typeof production?.name !== "string" || preview === undefined) return [];
    // The production name of every Worker in the stack: a Preview binding any of them resolves to
    // that production script's namespace, not the kit Worker's alone.
    const productionNames = new Set(
      workersOf(production).flatMap((worker) =>
        typeof worker.name === "string" ? [worker.name] : [],
      ),
    );
    const severity = claimsBaselineAtLeast050(project) ? "error" : "warn";
    return workersOf(preview)
      .flatMap((scope) => listOf(scope.durable_objects))
      .filter(
        (binding) => typeof binding.worker === "string" && productionNames.has(binding.worker),
      )
      .map((binding) =>
        finding(
          "BL-707",
          severity,
          config.path,
          `A Preview binds ${String(binding.binding)} to the production Worker's Durable Object class ${String(binding.class_name)}, which resolves to production's namespace.`,
          "Declare the class in the stack so the stage creates its own, instead of binding it by the production Worker's name.",
          lineOfMatch(config.text ?? "", new RegExp(`\\b${String(binding.binding)}\\b`)),
        ),
      );
  },
};

/** "Family.Kind" of a declared resource, for a message. */
function kindLabel(item: Record<string, unknown>): string {
  const family = typeof item.family === "string" ? item.family : "";
  const kind = typeof item.kind === "string" ? item.kind : "";
  return family === "" ? kind : `${family}.${kind}`;
}

/** The delivery rules, BL-701 to BL-710. */
export const deliveryRules: readonly StaticRule[] = [
  stackDeclaresWorker,
  providerFromCatalog,
  deliveryScripts,
  previewIsolated,
  stateGitignored,
  accessApplication,
  previewOwnsDurableObjects,
  productionIsNotAPreview,
  reservedStateNames,
  noNodeEnvInEnvFiles,
];
