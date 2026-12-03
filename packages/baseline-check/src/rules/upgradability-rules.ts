import { parse as parseYaml } from "yaml";
import type { BaselineFinding, BaselineProject, StaticRule } from "../baseline-check-types.ts";
import {
  detectKitMode,
  parseKitApp,
  parseRuleBlock,
  validateDecisionRecord,
  validateDetachRecord,
  type KitApp,
} from "../upgradability.ts";
import { claimsBaselineVersionAtLeast, finding } from "./rule-helpers.ts";

const MANIFEST = "kit-app.json";
const SNAPSHOT = "tooling/kit/kit-files.json";
const RECORD_LIMIT_BYTES = 64 * 1024;

/** The paths the kit's snapshot holds, or `undefined` when it cannot be read. */
function readKitFiles(project: BaselineProject): string[] | undefined {
  const text = project.readFile(SNAPSHOT);
  if (text === undefined) return undefined;
  try {
    const data: unknown = JSON.parse(text);
    const files = (data as { files?: unknown } | null)?.files;
    return files !== null && typeof files === "object" ? Object.keys(files) : undefined;
  } catch {
    return undefined;
  }
}

/** Whether `.copier-answers.yml` says `_detached: true`; `undefined` when there is no readable file. */
function copierSaysDetached(project: BaselineProject): boolean | undefined {
  const text = project.readFile(".copier-answers.yml");
  if (text === undefined) return undefined;
  try {
    const answers: unknown = parseYaml(text);
    return (answers as { _detached?: unknown } | null)?._detached === true;
  } catch {
    return undefined;
  }
}

/**
 * BL-801: an app made from the kit says what it owns in a valid `kit-app.json`, a standalone app
 * has the decision record that detached it, and the stay-upgradable rule block in `AGENTS.md` is
 * well formed. The checker `vp run kit:upstream-check` reads the same files through the same module
 * (`../upgradability.ts`), so the two cannot disagree. docs/design/stay-upgradable.md, section 1.12.
 *
 * Error for apps that claim baseline 2.0.0 or later, warning below. Never an error for the kit, an
 * overlay of it, or an app made with `vp create app` in a monorepo: none of them carries the file.
 */
const upgradability: StaticRule = {
  id: "BL-801",
  title:
    "The app keeps a valid kit-app.json, a standalone app has its detach decision record, and the stay-upgradable rule block in AGENTS.md is well formed",
  check(project) {
    const mode = detectKitMode((path) => project.inspectPath(path).kind !== "missing");
    if (mode === "kit" || mode === "overlay" || mode === "none") {
      return [
        finding(
          "BL-801",
          "info",
          MANIFEST,
          "Not a copy of the kit, so there is no kit-app.json to check.",
          "Nothing to do.",
        ),
      ];
    }
    const severity = claimsBaselineVersionAtLeast(project, 2, 0) ? "error" : "warn";
    const found: BaselineFinding[] = [];

    // (a) the manifest
    let manifest: KitApp | undefined;
    if (mode === "conflict") {
      found.push(
        finding(
          "BL-801",
          severity,
          MANIFEST,
          "kit-overlay.json and kit-app.json are both here.",
          "An overlay keeps kit-overlay.json; an app made from the kit keeps kit-app.json. Remove the one that does not describe this repository.",
        ),
      );
    } else if (mode === "app-missing-manifest") {
      found.push(
        finding(
          "BL-801",
          severity,
          MANIFEST,
          "kit-app.json is missing. This is a copy of the kit, so it needs one.",
          "Run `vp run kit:init` with the app's identity, or restore kit-app.json from Git history.",
        ),
      );
    } else {
      const text = project.readFile(MANIFEST);
      const parsed =
        text === undefined
          ? ({ ok: false, problems: ["it could not be read as a file"] } as const)
          : parseKitApp(text, {
              kitFiles: readKitFiles(project) ?? [],
              isLink: (path) => project.inspectPath(path).kind === "link",
            });
      if (parsed.ok) manifest = parsed.value;
      else {
        for (const problem of parsed.problems) {
          found.push(
            finding(
              "BL-801",
              severity,
              MANIFEST,
              `kit-app.json is invalid: ${problem}.`,
              "Fix it by hand, or restore kit-app.json from Git history. docs/design/stay-upgradable.md describes every field.",
            ),
          );
        }
      }
    }

    // (b) a standalone app has its record
    if (manifest?.upstream === "standalone" && manifest.detached) {
      const record = manifest.detached.record;
      const inspected = project.inspectPath(record);
      const problems =
        inspected.kind === "link"
          ? [`the record ${record} is a symbolic link`]
          : inspected.size > RECORD_LIMIT_BYTES
            ? [`the record ${record} is larger than 64 KiB`]
            : validateDetachRecord(record, project.readFile(record));
      for (const problem of problems) {
        found.push(
          finding(
            "BL-801",
            severity,
            record,
            `A standalone app needs its detach decision record, and ${problem}.`,
            "Detaching is the person's decision, written by `vp run kit:detach`. Restore the record from Git history; never write one to make this pass.",
          ),
        );
      }
    }

    // (c) the rule block in AGENTS.md
    const agents = project.readFile("AGENTS.md");
    const block = parseRuleBlock(agents);
    if (block.state === "malformed") {
      for (const { line, problem } of block.problems) {
        found.push(
          finding(
            "BL-801",
            severity,
            "AGENTS.md",
            `The stay-upgradable rule block in AGENTS.md is malformed: ${problem}.`,
            "Put the block back exactly as the kit ships it, between its two marker lines. If the person chose to remove the rule, remove both markers and everything between them.",
            line,
          ),
        );
      }
    } else if (manifest) {
      const line =
        block.state === "present"
          ? block.beginLine
          : block.state === "detached"
            ? block.line
            : undefined;
      if (manifest.upstream === "tracked" && block.state === "detached") {
        found.push(
          finding(
            "BL-801",
            severity,
            "AGENTS.md",
            "The stay-upgradable rule block in AGENTS.md is malformed: a detached note in a tracked app.",
            "Put the block back exactly as the kit ships it. Detaching is `vp run kit:detach`, with the person's approval.",
            line,
          ),
        );
      } else if (manifest.upstream === "standalone" && block.state === "present") {
        found.push(
          finding(
            "BL-801",
            severity,
            "AGENTS.md",
            "The stay-upgradable rule block in AGENTS.md is malformed: the rule block says the app takes kit releases, but kit-app.json says standalone.",
            "Replace the block with the one-line note `vp run kit:detach` writes, or restore kit-app.json.",
            line,
          ),
        );
      } else if (
        manifest.upstream === "standalone" &&
        block.state === "detached" &&
        manifest.detached &&
        block.record !== manifest.detached.record
      ) {
        found.push(
          finding(
            "BL-801",
            severity,
            "AGENTS.md",
            `The detached note in AGENTS.md names ${block.record}, but kit-app.json names ${manifest.detached.record}.`,
            "Make the note and kit-app.json name the same record.",
            line,
          ),
        );
      }
      if (manifest.upstream === "tracked" && block.state === "removed") {
        const removal = manifest.ruleRemoved;
        const inspected = removal ? project.inspectPath(removal.record) : undefined;
        const problems = !removal
          ? ["kit-app.json has no ruleRemoved record"]
          : inspected?.kind === "link"
            ? [`the record ${removal.record} is a symbolic link`]
            : (inspected?.size ?? 0) > RECORD_LIMIT_BYTES
              ? [`the record ${removal.record} is larger than 64 KiB`]
              : validateDecisionRecord(
                  "remove-rule",
                  removal.record,
                  project.readFile(removal.record),
                );
        if (problems.length === 0) {
          found.push(
            finding(
              "BL-801",
              "info",
              removal?.record ?? "AGENTS.md",
              `The stay-upgradable rule was removed by the person, as ${removal?.record} records; drift is reported but does not fail.`,
              "Nothing to do. To restore the rule, put the block back exactly as the kit ships it.",
            ),
          );
        }
        for (const problem of problems) {
          found.push(
            finding(
              "BL-801",
              severity,
              "AGENTS.md",
              `The stay-upgradable rule block is not in AGENTS.md, and ${problem}.`,
              "Only the person may remove the rule, and only with a dated decision record that names them (docs/upgrades.md). Put the block back exactly as the kit ships it; never remove it to make a check pass.",
            ),
          );
        }
      }
      if (manifest.upstream === "tracked" && block.state === "present" && manifest.ruleRemoved) {
        found.push(
          finding(
            "BL-801",
            "warn",
            "kit-app.json",
            "kit-app.json records a rule removal, but the rule block is in AGENTS.md.",
            "Remove ruleRemoved from kit-app.json, or remove the block with the person's approval.",
          ),
        );
      }
      const detachedFlag = copierSaysDetached(project);
      if (detachedFlag !== undefined && (manifest.upstream === "standalone") !== detachedFlag) {
        found.push(
          finding(
            "BL-801",
            "warn",
            ".copier-answers.yml",
            manifest.upstream === "standalone"
              ? ".copier-answers.yml does not say _detached: true, but kit-app.json says standalone."
              : ".copier-answers.yml says _detached: true, but kit-app.json says tracked.",
            "Make the two agree: `vp run kit:detach` writes both.",
          ),
        );
      }
    }
    return found;
  },
};

export const upgradabilityRules: readonly StaticRule[] = [upgradability];
