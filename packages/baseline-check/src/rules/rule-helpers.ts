import type {
  BaselineFinding,
  BaselineProject,
  FindingSeverity,
  ProjectFile,
} from "../baseline-check-types.ts";
import { lineOfOffset } from "../jsonc-text.ts";

/** Builds a finding; `line` is omitted when unknown. */
export function finding(
  ruleId: string,
  severity: FindingSeverity,
  file: string,
  message: string,
  fix: string,
  line?: number,
): BaselineFinding {
  return line === undefined
    ? { ruleId, severity, file, message, fix }
    : { ruleId, severity, file, line, message, fix };
}

/** Replaces comment text with spaces so line numbers and offsets survive. */
export function blankComments(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, " "))
    .replace(
      /(^|[^:"'`\\])\/\/[^\n]*/g,
      (match, lead: string) => lead + match.slice(lead.length).replace(/[^\n]/g, " "),
    );
}

/** Calls `visit` for each match of `pattern` in `file`, with its 1-based line. */
export function eachMatch(
  file: ProjectFile,
  text: string,
  pattern: RegExp,
  visit: (match: RegExpExecArray, line: number) => void,
): void {
  const global = new RegExp(
    pattern.source,
    pattern.flags.includes("g") ? pattern.flags : `${pattern.flags}g`,
  );
  for (const match of text.matchAll(global)) {
    visit(match, lineOfOffset(file.text, match.index));
  }
}

/** True when the path is under a directory named like `packages/ui/` (the design-system owner). */
export function isDesignSystemPath(path: string): boolean {
  return /(^|\/)packages\/ui\//.test(path);
}

/**
 * Whether `service.yaml` claims at least baseline `0.<minor>` (`baseline.version`, major.minor
 * only). Rules added in a release are errors for apps that claim it and warnings below, so an app
 * moves when it takes the release.
 */
export function claimsBaselineAtLeast(project: BaselineProject, minor: number): boolean {
  const version = project.serviceYaml.data?.baseline?.version;
  const match = typeof version === "string" ? /^(\d+)\.(\d+)/.exec(version) : null;
  if (match === null) return false;
  return Number(match[1]) > 0 || Number(match[2]) >= minor;
}

/** Whether `service.yaml` claims at least baseline `<major>.<minor>`. */
export function claimsBaselineVersionAtLeast(
  project: BaselineProject,
  major: number,
  minor: number,
): boolean {
  const version = project.serviceYaml.data?.baseline?.version;
  const match = typeof version === "string" ? /^(\d+)\.(\d+)/.exec(version) : null;
  if (match === null) return false;
  return Number(match[1]) > major || (Number(match[1]) === major && Number(match[2]) >= minor);
}
