import { parseArgs } from "node:util";
import { resolve } from "node:path";
import type { BaselineReport } from "./baseline-check-types.ts";
import { runBaselineCheck } from "./run-baseline-check.ts";

const USAGE = "Usage: baseline-check <app-dir> [--json] [--repo-root <dir>]";

/** Formats a report as the human-readable text printed without --json. */
export function formatReport(report: BaselineReport): string {
  const lines = [`baseline-check ${report.app} against baseline ${report.baselineVersion}`, ""];
  for (const finding of report.findings) {
    const location = finding.line === undefined ? finding.file : `${finding.file}:${finding.line}`;
    lines.push(
      `${finding.severity} ${finding.ruleId} ${location}`,
      `  ${finding.message}`,
      `  fix: ${finding.fix}`,
    );
  }
  for (const item of report.manual) {
    lines.push(`manual ${item.ruleId} ${item.title}`, `  check: ${item.guidance}`);
  }
  const { errors, warnings, notes, manual } = report.summary;
  lines.push(
    "",
    `${errors} error(s), ${warnings} warning(s), ${notes} note(s), ${manual} manual check(s).`,
  );
  return lines.join("\n");
}

/** Runs the command line and returns the process exit code (1 when any rule errors). */
export async function runCommandLine(
  argv: readonly string[],
  workingDirectory: string,
): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      options: { json: { type: "boolean" }, "repo-root": { type: "string" } },
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    console.error(
      `baseline-check: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
    );
    return 2;
  }
  const [appDirectory] = parsed.positionals;
  if (!appDirectory || parsed.positionals.length > 1) {
    console.error(USAGE);
    return 2;
  }
  const repoRoot = parsed.values["repo-root"];
  const report = runBaselineCheck({
    appDirectory: resolve(workingDirectory, appDirectory),
    ...(repoRoot === undefined ? {} : { repoRoot: resolve(workingDirectory, repoRoot) }),
  });
  console.log(parsed.values.json ? JSON.stringify(report, null, 2) : formatReport(report));
  return report.summary.errors > 0 ? 1 : 0;
}
