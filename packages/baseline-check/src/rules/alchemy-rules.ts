import { parse as parseYaml } from "yaml";
import type { BaselineProject, StaticRule } from "../baseline-check-types.ts";
import { lineOfMatch } from "../jsonc-text.ts";
import { finding } from "./rule-helpers.ts";
import { readPackageScripts } from "./worker-rules.ts";
import { isExternallyOwned, listBoundResources, readExternalBindings } from "./bound-resources.ts";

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
    if (text === undefined) {
      return [
        finding(
          "BL-601",
          "error",
          path,
          "alchemy.run.ts is missing.",
          "Add the app's Alchemy stack, which declares its Worker (see the kit's alchemy.run.ts).",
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
    if (stages.some((stage) => stage === undefined)) {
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

/**
 * BL-602: every bound D1, R2, KV and Queue is constructed by the stack (so Alchemy creates and
 * destroys it with the app) or, when another stack owns it, a ref to it
 * (`Cloudflare.D1.Database.ref(id, { stack })`) whose binding is listed in service.yaml
 * `alchemy.external` with that stack as its owner. A hand-written `{ type: "d1" }` object is not a
 * binding: Alchemy uploads it as JSON text.
 */
const resourcesDeclared: StaticRule = {
  id: "BL-602",
  title:
    "Every D1, R2, KV and Queue the Worker binds is constructed in the Alchemy stack (alchemy.run.ts or infra/app.ts) or a ref listed in alchemy.external",
  check(project) {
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
          "Write `alchemy.external` as a list of `{ binding, owner, reason? }` with non-empty strings; owner is the stack name the ref names.",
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
            `alchemy.external lists binding "${entry.binding}" but the Worker binds no D1, R2, KV or Queue resource with that name.`,
            "Remove the entry or fix the binding name.",
          ),
        );
      }
    }
    const stack = project.workerConfig;
    for (const resource of resources) {
      if (!resource.handWritten || isExternallyOwned(project, resource)) continue;
      found.push(
        finding(
          "BL-602",
          "error",
          stack.path,
          `${resource.kind} ${resource.binding ?? "?"} is a ref to a resource that stack "${resource.owner ?? "(none)"}" owns, but service.yaml alchemy.external does not list that binding with that owner.`,
          "Construct it in the Alchemy stack (infra/app.ts is the place for your own resources), or, if another stack owns it, list its binding in service.yaml `alchemy.external` with the stack the ref names as owner.",
          lineOfMatch(stack.text ?? "", new RegExp(`\\b${resource.binding ?? "?"}\\b`)),
        ),
      );
    }
    return found;
  },
};

/** Placeholder D1 and namespace ids a fresh copy carries until the first deploy. */
const PLACEHOLDER_ID = /["'](0{8}-0{4}-(?:0{4}|4000)-(?:0{4}|8000)-0{11}\d)["']/g;

/**
 * BL-603: no resource id is written into the repository. The stack creates the resources and
 * Alchemy keeps their ids in its state, so there is no `deployment.json`, no id in `alchemy.run.ts`
 * or `infra/app.ts`, and no placeholder id left from an older copy.
 */
const resourceIdsMatchStack: StaticRule = {
  id: "BL-603",
  title:
    "No resource id is written into the repository: the stack creates the resources and Alchemy keeps their ids (no deployment.json)",
  check(project) {
    const found = [];
    const stackPath = project.workerConfig.path;
    const folder = stackPath.replace(/alchemy\.run\.ts$/, "");
    for (const record of [`${folder}deployment.json`, `${folder}apps/web/deployment.json`]) {
      if (project.readFile(record) !== undefined) {
        found.push(
          finding(
            "BL-603",
            "error",
            record,
            "deployment.json is still in the repository.",
            "Delete it: Alchemy creates the resources and keeps their ids in its state, and the Worker binds them from the stack.",
          ),
        );
      }
    }
    const sources: [string, string][] = [[stackPath, project.workerConfig.text ?? ""]];
    const own = project.readFile(`${folder}infra/app.ts`);
    if (own !== undefined) sources.push([`${folder}infra/app.ts`, own]);
    for (const [path, text] of sources) {
      for (const match of text.matchAll(PLACEHOLDER_ID)) {
        found.push(
          finding(
            "BL-603",
            "warn",
            path,
            `Placeholder resource id ${match[1]}.`,
            "Remove the id: construct the resource in the stack and bind it, so Alchemy creates it and supplies its id.",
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
            `Catalog pins ${name} to ${typeof catalog[name] === "string" ? catalog[name] : "nothing"}, expected ${pin}.`,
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
