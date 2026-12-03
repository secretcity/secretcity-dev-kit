import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import {
  BASELINE_RULES,
  BASELINE_VERSION,
} from "../../../../packages/baseline-check/src/baseline-rules.ts";
import {
  createFixtureProject,
  type FixtureProject,
} from "../../../../packages/baseline-check/src/fixture-project.ts";
import { runBaselineCheck } from "../../../../packages/baseline-check/src/run-baseline-check.ts";
import {
  evaluateCloudflareConfig,
  type CloudflareConfigEvaluation,
} from "../../../../packages/baseline-check/src/worker-config.ts";
import { PATTERNS, type PatternEntry } from "./registry.ts";
import { REPOSITORY_ROOT } from "./repository-root.ts";

/**
 * Every "don't" on a pattern page is a fixture: copied into a passing app, `baseline-check` must
 * fail the rule the page names. Every "do" must leave that app with no error at all. If a rule
 * stops catching its "don't", or a "do" starts breaking something, this file fails.
 */

let project: FixtureProject | undefined;

afterEach(() => {
  project?.dispose();
  project = undefined;
});

// The passing fixture's Worker configuration is the same text in every copy: evaluate it once.
let evaluation: CloudflareConfigEvaluation | undefined;
function evaluateOnce(configFile: string): CloudflareConfigEvaluation {
  evaluation ??= evaluateCloudflareConfig(configFile);
  return evaluation;
}

function installAt(pattern: PatternEntry, file: string): string {
  return pattern.installAt ?? `apps/web/src/patterns/${pattern.id}${extname(file)}`;
}

/** A new app claims the current baseline, so every rule is at full strength. */
function freshApp(): FixtureProject {
  const app = createFixtureProject();
  app.replaceInFile("service.yaml", "version: 0.5.0", `version: ${BASELINE_VERSION}`);
  return app;
}

function checkWith(pattern: PatternEntry, file: string) {
  project = freshApp();
  project.writeFile(installAt(pattern, file), readFileSync(`${REPOSITORY_ROOT}/${file}`, "utf8"));
  return runBaselineCheck({
    appDirectory: project.appDirectory,
    repoRoot: project.root,
    now: new Date("2026-11-08T00:00:00Z"),
    evaluateCloudflareConfig: evaluateOnce,
  });
}

describe("the pattern examples against baseline-check", () => {
  test("the passing fixture has no errors to begin with", () => {
    project = freshApp();
    const report = runBaselineCheck({
      appDirectory: project.appDirectory,
      repoRoot: project.root,
      now: new Date("2026-11-08T00:00:00Z"),
      evaluateCloudflareConfig: evaluateOnce,
    });
    expect(report.findings.filter((finding) => finding.severity === "error")).toEqual([]);
  });

  for (const pattern of PATTERNS) {
    describe(pattern.id, () => {
      test(`the don't names ${pattern.dont.rule}, a rule baseline-check checks`, () => {
        const rule = BASELINE_RULES.find((candidate) => candidate.id === pattern.dont.rule);
        expect(rule, `${pattern.dont.rule} is not a baseline rule`).toBeDefined();
        expect(rule !== undefined && "check" in rule, `${pattern.dont.rule} is a manual rule`).toBe(
          true,
        );
      });

      test(`the don't fails ${pattern.dont.rule}`, () => {
        const report = checkWith(pattern, pattern.dont.file);
        const errors = report.findings.filter(
          (finding) => finding.severity === "error" && finding.ruleId === pattern.dont.rule,
        );
        expect(
          errors.length,
          `${pattern.dont.file} no longer fails ${pattern.dont.rule}`,
        ).toBeGreaterThan(0);
        expect(report.rules.find((rule) => rule.id === pattern.dont.rule)?.outcome).toBe("fail");
      });

      test("the do leaves the app with no error", () => {
        const report = checkWith(pattern, pattern.do.file);
        expect(report.findings.filter((finding) => finding.severity === "error")).toEqual([]);
      });
    });
  }
});
