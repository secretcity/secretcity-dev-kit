import type { StaticRule } from "../baseline-check-types.ts";
import { lineOfMatch } from "../jsonc-text.ts";
import { finding } from "./rule-helpers.ts";

/** BL-101: service.yaml is schema 3 with its required fields. */
const serviceYamlSchema: StaticRule = {
  id: "BL-101",
  title: "service.yaml is schema 3 with id, app, kind and baseline.version",
  check(project) {
    const file = project.serviceYaml.path;
    const data = project.serviceYaml.data;
    const fix =
      "Rewrite service.yaml as schema 3 (docs/baseline.md section 1) and run `vp run catalog:validate`.";
    if (!data)
      return [
        finding("BL-101", "error", file, "service.yaml is missing or is not valid YAML.", fix),
      ];
    const text = project.serviceYaml.text ?? "";
    const problems: string[] = [];
    if (data.schemaVersion !== 3)
      problems.push(`schemaVersion is ${String(data.schemaVersion)}, expected 3`);
    if (typeof data.id !== "string" || data.id === "") problems.push("id is missing");
    if (typeof data.app !== "string" || data.app === "") problems.push("app is missing");
    if (data.kind !== "web" && data.kind !== "service")
      problems.push("kind must be web or service");
    if (typeof data.baseline?.version !== "string") problems.push("baseline.version is missing");
    return problems.map((problem) =>
      finding(
        "BL-101",
        "error",
        file,
        `service.yaml: ${problem}.`,
        fix,
        lineOfMatch(text, /^schemaVersion:/m) ?? 1,
      ),
    );
  },
};

/** BL-102: app is lowercase kebab-case and unique across the repo. */
const appIdUnique: StaticRule = {
  id: "BL-102",
  title: "app is lowercase kebab-case and unique across the repo",
  check(project) {
    const app = project.serviceYaml.data?.app;
    const file = project.serviceYaml.path;
    if (typeof app !== "string") return [];
    const line = lineOfMatch(project.serviceYaml.text ?? "", /^app:/m);
    const found = [];
    if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(app)) {
      found.push(
        finding(
          "BL-102",
          "error",
          file,
          `app "${app}" is not lowercase kebab-case.`,
          "Rename `app` to a lowercase kebab-case app id, e.g. `finance`.",
          line,
        ),
      );
    }
    for (const otherPath of project.allServiceYamlPaths()) {
      if (otherPath === file) continue;
      const other = project.readFile(otherPath);
      if (other !== undefined && new RegExp(`^app:\\s*["']?${app}["']?\\s*$`, "m").test(other)) {
        found.push(
          finding(
            "BL-102",
            "error",
            file,
            `app "${app}" is also declared in ${otherPath}.`,
            "Give each app its own unique `app` id; it names the app everywhere it is registered.",
            line,
          ),
        );
      }
    }
    return found;
  },
};

/** The identity and registration rules, BL-101 and BL-102. */
export const identityRules: readonly StaticRule[] = [serviceYamlSchema, appIdUnique];
