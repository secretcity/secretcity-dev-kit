import { expect, test } from "vite-plus/test";
import { KIT_CONSTRAINTS, KIT_RULES, SKILLS, STARTER_PROMPTS } from "./kit-guide.ts";

/**
 * These tests read the kit's own `AGENTS.md` and docs, so they run only where the kit's tree is
 * around the app: a generated app has this file but not those.
 */
const KIT_MARKER = import.meta.glob("../../../../tooling/kit/generate-agent-docs.mjs");
const inKit = Object.keys(KIT_MARKER).length > 0;
const AGENTS_MD: string = (Object.values(
  import.meta.glob("../../../../AGENTS.md", { eager: true, import: "default", query: "?raw" }),
)[0] ?? "") as string;
/** The baseline's rule tables: docs/baseline.md and docs/delivery.md (BL-701 to BL-707). */
const BASELINE_MD: string = Object.values(
  import.meta.glob(["../../../../docs/baseline.md", "../../../../docs/delivery.md"], {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).join("\n");

/** The rows of the skills table in AGENTS.md: name from the link text, "Load it to" from the cell. */
function skillsTable(markdown: string): { name: string; loadTo: string }[] {
  const section = markdown.split(/^## Skills$/m)[1]?.split(/^## /m)[0] ?? "";
  return section
    .split("\n")
    .filter((line) => line.startsWith("| [`"))
    .map((line) => {
      const cells = line.split("|").map((cell) => cell.trim());
      return { name: /^\[`([^`]+)`\]/.exec(cells[1] ?? "")?.[1] ?? "", loadTo: cells[2] ?? "" };
    });
}

test.skipIf(!inKit)("SKILLS equals the skills table in AGENTS.md, in order", () => {
  expect(skillsTable(AGENTS_MD).length).toBeGreaterThan(0);
  expect(SKILLS).toEqual(skillsTable(AGENTS_MD));
});

test("every starter prompt names a skill that exists, and says what not to do", () => {
  const names = new Set(SKILLS.map((skill) => skill.name));
  expect(new Set(STARTER_PROMPTS.map((prompt) => prompt.id)).size).toBe(STARTER_PROMPTS.length);
  for (const prompt of STARTER_PROMPTS) {
    expect(prompt.skills.length, prompt.id).toBeGreaterThan(0);
    for (const skill of prompt.skills) {
      expect(names.has(skill), `${prompt.id}: ${skill}`).toBe(true);
      expect(prompt.prompt, prompt.id).toContain(skill);
    }
    expect(prompt.prompt, prompt.id).toContain("vp run ready");
    expect(prompt.prompt, prompt.id).toMatch(/never deploy/i);
  }
});

test.skipIf(!inKit)("every rule cites baseline rules that exist", () => {
  expect(KIT_RULES).toHaveLength(5);
  for (const rule of KIT_RULES) {
    expect(rule.checks.length, rule.id).toBeGreaterThan(0);
    for (const { id } of rule.checks)
      expect(BASELINE_MD, `${rule.id}: ${id}`).toContain(`| ${id} `);
  }
});

test("a rule no baseline rule fully checks says so, and no check claims more than it enforces", () => {
  // These three have a part no baseline rule reads; each names it as a manual review.
  for (const id of ["no-secrets", "a-person-deploys", "pull-request-and-preview"]) {
    expect(KIT_RULES.find((rule) => rule.id === id)?.review, id).toMatch(/^Review: /);
  }
  for (const rule of KIT_RULES) {
    for (const check of rule.checks) expect(check.enforces.length, check.id).toBeGreaterThan(20);
  }
});

test.skipIf(!inKit)("the rules are the ones AGENTS.md lists", () => {
  const section = AGENTS_MD.split(/^## Rules that never change$/m)[1]?.split(/^## /m)[0] ?? "";
  const bullets = section.split("\n").filter((line) => line.startsWith("- "));
  expect(bullets).toHaveLength(KIT_RULES.length);
});

test("constraints are unique and written out", () => {
  expect(new Set(KIT_CONSTRAINTS.map((item) => item.id)).size).toBe(KIT_CONSTRAINTS.length);
  for (const item of KIT_CONSTRAINTS) expect(item.text.length, item.id).toBeGreaterThan(40);
});
