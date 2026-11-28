import { parse as parseYaml } from "yaml";
import type { BaselineProject, StaticRule } from "../baseline-check-types.ts";
import { lineOfMatch } from "../jsonc-text.ts";
import { finding } from "./rule-helpers.ts";
import { readPackageScripts } from "./worker-rules.ts";
import {
  declaresAccessApps,
  isExternallyOwned,
  listBoundResources,
  ownsNoResources,
  readExternalBindings,
} from "./bound-resources.ts";

/** Alchemy and Effect pins of baseline 0.5.0; apps take them from the workspace catalog. */
export const BASELINE_DEPENDENCY_PINS: Readonly<Record<string, string>> = {
  alchemy: "2.0.0-beta.85",
  effect: "4.1.2",
};

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function alchemyFile(project: BaselineProject): { path: string; text: string | undefined } {
  const path = project.relativePath(`${project.configRoot}/alchemy.run.ts`);
  return { path, text: project.readFile(path) };
}

/** BL-601: alchemy.run.ts exists, its stack name is service.yaml id, its stage is fixed. */
const alchemyStack: StaticRule = {
  id: "BL-601",
  title:
    "alchemy.run.ts exists, its stack name is the service.yaml id and its stage is fixed (prod)",
  check(project) {
    const { path, text } = alchemyFile(project);
    const ownsNothing = ownsNoResources(project);
    if (text === undefined && ownsNothing) {
      return [
        finding(
          "BL-601",
          "info",
          path,
          "Skipped: every bound resource is external (service.yaml alchemy.external) and the app declares no Access applications, so it has no Alchemy stack.",
          "Add alchemy.run.ts when the app starts owning a resource or an Access application.",
        ),
      ];
    }
    if (text === undefined) {
      return [
        finding(
          "BL-601",
          "error",
          path,
          "alchemy.run.ts is missing.",
          "Add the app's Alchemy stack beside its Worker configuration (see the kit's alchemy.run.ts).",
        ),
      ];
    }
    const found = [];
    const id = project.serviceYaml.data?.id;
    const readsServiceYaml = /service\.yaml/.test(text);
    const literalName = new RegExp(
      `Alchemy\\.Stack\\(\\s*["'\`]${typeof id === "string" ? id : ""}["'\`]`,
    ).test(text);
    if (!readsServiceYaml && !literalName) {
      found.push(
        finding(
          "BL-601",
          "error",
          path,
          "The stack name is not derived from service.yaml id.",
          "Read `id` from service.yaml for `Alchemy.Stack(...)`, as the kit's alchemy.run.ts does.",
          lineOfMatch(text, /Alchemy\.Stack/),
        ),
      );
    }
    const scripts = readPackageScripts(project);
    const stages = ["infra:plan", "infra:deploy"].map(
      (name) => /--stage\s+(\S+)/.exec(scripts[name] ?? "")?.[1],
    );
    const scriptsFile = project.relativePath(`${project.configRoot}/package.json`);
    const hasNoInfraScripts =
      scripts["infra:plan"] === undefined && scripts["infra:deploy"] === undefined;
    if (ownsNothing && hasNoInfraScripts) {
      // An app that owns nothing needs no infra scripts (BL-504 notes it); there is no stage to check.
    } else if (stages.some((stage) => stage === undefined)) {
      found.push(
        finding(
          "BL-601",
          "error",
          scriptsFile,
          "infra:plan and infra:deploy do not both fix a --stage.",
          "Run Alchemy as `alchemy plan --stage prod` and `alchemy deploy --stage prod`.",
        ),
      );
    } else if (stages[0] !== stages[1]) {
      found.push(
        finding(
          "BL-601",
          "error",
          scriptsFile,
          `infra:plan uses stage ${stages[0]} but infra:deploy uses ${stages[1]}.`,
          "Use one fixed stage in both scripts.",
        ),
      );
    } else if (stages[0] !== "prod") {
      found.push(
        finding(
          "BL-601",
          "warn",
          scriptsFile,
          `The fixed stage is "${stages[0]}", not "prod".`,
          "Changing the stage of a deployed stack is a planned state migration; plan it, do not rename in place.",
        ),
      );
    }
    return found;
  },
};

/** BL-602: every bound D1, R2, KV and Queue is declared in the stack or listed as external. */
const resourcesDeclared: StaticRule = {
  id: "BL-602",
  title:
    "Every D1, R2, KV, Queue and Access application the Worker binds is declared in the Alchemy stack or listed in alchemy.external",
  check(project) {
    const { path, text } = alchemyFile(project);
    const id = project.serviceYaml.data?.id;
    const found = [];
    const external = readExternalBindings(project);
    const serviceYamlPath = project.serviceYaml.path;
    if (external.malformed > 0) {
      found.push(
        finding(
          "BL-602",
          "error",
          serviceYamlPath,
          `alchemy.external has ${external.malformed} malformed entr${external.malformed === 1 ? "y" : "ies"}.`,
          "Write `alchemy.external` as a list of `{ binding, owner, reason? }` with non-empty strings.",
        ),
      );
    }
    const resources = listBoundResources(project);
    const boundNames = new Set(resources.flatMap((resource) => resource.binding ?? []));
    for (const entry of external.entries) {
      if (!boundNames.has(entry.binding)) {
        found.push(
          finding(
            "BL-602",
            "warn",
            serviceYamlPath,
            `alchemy.external lists binding "${entry.binding}" but the Worker configuration binds no D1, R2, KV or Queue resource with that name.`,
            "Remove the entry or fix the binding name.",
          ),
        );
      }
    }
    // A missing alchemy.run.ts is BL-601's finding; only the service.yaml checks above apply.
    if (text === undefined) return found;
    for (const resource of resources) {
      const { kind, name } = resource;
      if (name === undefined || isExternallyOwned(project, resource)) continue;
      const suffix =
        typeof id === "string" && name.startsWith(id) ? name.slice(id.length) : undefined;
      const declared =
        text.includes(name) || (suffix !== undefined && suffix !== "" && text.includes(suffix));
      if (!declared) {
        found.push(
          finding(
            "BL-602",
            "error",
            project.workerConfig.path,
            `${kind} "${name}" is bound but not declared in alchemy.run.ts.`,
            "Declare it in the app's Alchemy stack (adopt it with `adopt(true)` if it already exists), or, if another stack owns it, list its binding in service.yaml `alchemy.external` with the owner.",
            lineOfMatch(
              project.workerConfig.text ?? "",
              new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
            ),
          ),
        );
      }
    }
    const ownKvNamespaces = resources.filter(
      (resource) => resource.kind === "KV namespace" && !isExternallyOwned(project, resource),
    );
    if (ownKvNamespaces.length > 0 && !/KV\.|KVNamespace|Namespace\(/.test(text)) {
      found.push(
        finding(
          "BL-602",
          "error",
          project.workerConfig.path,
          "KV namespaces are bound but alchemy.run.ts declares none.",
          "Declare each KV namespace in the Alchemy stack, or list its binding in service.yaml `alchemy.external`.",
          lineOfMatch(project.workerConfig.text ?? "", /kv_namespaces|bindings\.kv/),
        ),
      );
    }
    if (declaresAccessApps(text) && !/adopt\(\s*true\s*\)/.test(text)) {
      found.push(
        finding(
          "BL-602",
          "error",
          path,
          "declareAccessApps is used without adopt(true).",
          "Declare Access applications with `adopt(true)` so existing ones are adopted, not recreated.",
          lineOfMatch(text, /declareAccessApps/),
        ),
      );
    }
    return found;
  },
};

/** Placeholder D1 and namespace ids a fresh copy carries until the first deploy. */
const PLACEHOLDER_ID = /["'](0{8}-0{4}-(?:0{4}|4000)-(?:0{4}|8000)-0{11}\d)["']/g;

/**
 * BL-603: ids in the Worker configuration are the ones the stack outputs. The kit keeps them in
 * `deployment.json` beside `cloudflare.config.ts`, which `vp run deploy` writes; older apps keep
 * them in the configuration itself. Both are checked for placeholders.
 */
const resourceIdsMatchStack: StaticRule = {
  id: "BL-603",
  title:
    "Database and namespace ids in the Worker configuration are the ones the stack outputs (vp run deploy writes deployment.json)",
  check(project) {
    const found = [];
    const configPath = project.workerConfig.path;
    const recordPath = configPath.replace(/cloudflare\.config\.ts$/, "deployment.json");
    const sources: [string, string][] = [[configPath, project.workerConfig.text ?? ""]];
    if (recordPath !== configPath) {
      const record = project.readFile(recordPath);
      if (record !== undefined) sources.push([recordPath, record]);
    }
    for (const [path, text] of sources) {
      for (const match of text.matchAll(PLACEHOLDER_ID)) {
        found.push(
          finding(
            "BL-603",
            "warn",
            path,
            `Placeholder resource id ${match[1]}.`,
            "Run `vp run deploy`: it creates the resources and writes their ids to deployment.json.",
            lineOfMatch(text, new RegExp(match[1] ?? "")),
          ),
        );
      }
    }
    return found;
  },
};

function catalogOf(project: BaselineProject): Record<string, unknown> {
  for (let directory = project.configRoot; ; directory = `${directory}/..`) {
    const path = project.relativePath(`${directory}/pnpm-workspace.yaml`);
    const text = project.readFile(path);
    if (text !== undefined) {
      try {
        return recordOf(recordOf(parseYaml(text))?.catalog) ?? {};
      } catch {
        return {};
      }
    }
    if (project.relativePath(directory) === "" || project.relativePath(directory).startsWith(".."))
      return {};
  }
}

/** BL-604: Alchemy and Effect versions come from the workspace catalog at the baseline pins. */
const dependencyPins: StaticRule = {
  id: "BL-604",
  title: "Alchemy and Effect versions come from the workspace catalog at the baseline's pins",
  check(project) {
    const found = [];
    const catalog = catalogOf(project);
    for (const [name, pin] of Object.entries(BASELINE_DEPENDENCY_PINS)) {
      if (catalog[name] !== pin) {
        found.push(
          finding(
            "BL-604",
            "error",
            "pnpm-workspace.yaml",
            `Catalog pins ${name} to ${String(catalog[name] ?? "nothing")}, expected ${pin}.`,
            `Set \`${name}: ${pin}\` in the pnpm-workspace.yaml catalog.`,
          ),
        );
      }
    }
    for (const directory of new Set([project.configRoot, project.appDir])) {
      const path = project.relativePath(`${directory}/package.json`);
      const text = project.readFile(path);
      if (text === undefined) continue;
      let parsed: Record<string, unknown> | undefined;
      try {
        parsed = recordOf(JSON.parse(text));
      } catch {
        parsed = undefined;
      }
      for (const section of ["dependencies", "devDependencies"]) {
        for (const [name, version] of Object.entries(recordOf(parsed?.[section]) ?? {})) {
          if (name in BASELINE_DEPENDENCY_PINS && version !== "catalog:") {
            found.push(
              finding(
                "BL-604",
                "error",
                path,
                `${name} is "${String(version)}", not "catalog:".`,
                `Use \`"${name}": "catalog:"\` so the version follows the workspace pin.`,
                lineOfMatch(text, new RegExp(`"${name}"`)),
              ),
            );
          }
        }
      }
    }
    return found;
  },
};

/** The configuration rules, BL-601 to BL-604. */
export const alchemyRules: readonly StaticRule[] = [
  alchemyStack,
  resourcesDeclared,
  resourceIdsMatchStack,
  dependencyPins,
];
