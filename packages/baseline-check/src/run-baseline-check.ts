import type {
  BaselineReport,
  BaselineFinding,
  ManualRule,
  StaticRule,
} from "./baseline-check-types.ts";
import { BASELINE_RULES, BASELINE_VERSION } from "./baseline-rules.ts";
import { loadBaselineProject, type LoadBaselineProjectOptions } from "./load-baseline-project.ts";

function isManualRule(rule: StaticRule | ManualRule): rule is ManualRule {
  return "manual" in rule;
}

/** Checks one app against every baseline rule and returns the report. */
export function runBaselineCheck(options: LoadBaselineProjectOptions): BaselineReport {
  const project = loadBaselineProject(options);
  const findings: BaselineFinding[] = [];
  const rules: BaselineReport["rules"][number][] = [];
  const manual: { ruleId: string; title: string; guidance: string }[] = [];

  for (const rule of BASELINE_RULES) {
    if (isManualRule(rule)) {
      manual.push({ ruleId: rule.id, title: rule.title, guidance: rule.manual });
      rules.push({ id: rule.id, title: rule.title, outcome: "manual" });
      continue;
    }
    const guidance = rule.manualGuidance?.(project);
    if (guidance !== undefined) {
      manual.push({ ruleId: rule.id, title: rule.title, guidance });
      rules.push({ id: rule.id, title: rule.title, outcome: "manual" });
      continue;
    }
    const ruleFindings = rule.check(project);
    findings.push(...ruleFindings);
    rules.push({
      id: rule.id,
      title: rule.title,
      outcome: ruleFindings.some((candidate) => candidate.severity === "error") ? "fail" : "pass",
    });
  }

  const app = project.serviceYaml.data?.app;
  return {
    app: typeof app === "string" ? app : "(unknown)",
    baselineVersion: BASELINE_VERSION,
    summary: {
      errors: findings.filter((candidate) => candidate.severity === "error").length,
      warnings: findings.filter((candidate) => candidate.severity === "warn").length,
      notes: findings.filter((candidate) => candidate.severity === "info").length,
      manual: manual.length,
    },
    rules,
    findings,
    manual,
  };
}
