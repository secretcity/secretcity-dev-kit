import {
  existsSync,
  lstatSync,
  readlinkSync,
  readFileSync,
  readdirSync,
  realpathSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { parse } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
const inKit = existsSync(join(root, "apps/reference"));
const MAX_SKILL_LINES = 150;
const MAX_DESCRIPTION_CHARACTERS = 1024;
const REPOSITORY_PATH_PREFIXES = ["apps/", "packages/", "docs/", "tooling/", "migrations/"];

/** Splits a SKILL.md into its parsed YAML frontmatter and the body that follows it. */
export function readSkillFile(text) {
  const match = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
  if (!match) return { frontmatter: undefined, body: text };
  return { frontmatter: parse(match[1]), body: match[2] };
}

/** Lists the repository paths a skill names in backticks (prefix `apps/`, `packages/`, `docs/`, `tooling/` or `migrations/`). Placeholders and globs are skipped. */
export function findMentionedRepositoryPaths(body) {
  const paths = new Set();
  for (const [, span] of body.matchAll(/`([^`\s]+)`/g)) {
    if (!REPOSITORY_PATH_PREFIXES.some((prefix) => span.startsWith(prefix))) continue;
    if (/[<>*{}$]/.test(span)) continue;
    paths.add(span.replace(/[#:].*$/, "").replace(/[.,;]+$/, ""));
  }
  return [...paths];
}

/** Lists the relative Markdown link targets of a skill (`[text](../../docs/x.md#anchor)`), without anchors. */
export function findRelativeLinkTargets(body) {
  const targets = new Set();
  for (const [, target] of body.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:|^#/.test(target)) continue;
    targets.add(target.replace(/#.*$/, ""));
  }
  return [...targets];
}

const skillsDirectory = join(root, "skills");
const skillNames = readdirSync(skillsDirectory, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();

test("the kit ships its task skills", () => {
  expect(skillNames).toEqual([
    "add-page",
    "add-resource",
    "align-app",
    "assistant-panel",
    "deploy",
    "design-system-theme",
    "kumo-packaging",
    "manage-state-and-config",
    "new-app",
    "new-service",
    "release-baseline",
    "ship-change",
    "ui-guidelines",
    "use-pattern-pages",
    "verify-preview",
  ]);
});

test("native discovery has exactly one portable link per app skill", () => {
  const native = join(root, ".agents/skills");
  expect(readdirSync(native).sort()).toEqual(
    skillNames.filter((name) => name !== "release-baseline"),
  );
  for (const name of readdirSync(native)) {
    expect(readlinkSync(join(native, name))).toBe("../../skills/" + name);
    expect(realpathSync(join(native, name, "SKILL.md"))).toBe(
      join(skillsDirectory, name, "SKILL.md"),
    );
  }
  if (inKit)
    expect(parse(readFileSync(join(root, "copier.yml"), "utf8"))._preserve_symlinks).toBe(true);
});

test(".claude/skills is a relative symlink to skills/ so Claude Code finds the skills", () => {
  const link = join(root, ".claude/skills");
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(realpathSync(link)).toBe(realpathSync(skillsDirectory));
});

test("AGENTS.md and README.md point agents at the skills", () => {
  const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
  const readme = readFileSync(join(root, "README.md"), "utf8");
  for (const name of skillNames) {
    expect(agents, `AGENTS.md must list the ${name} skill`).toContain(`skills/${name}/SKILL.md`);
  }
  expect(readme).toContain("skills/");
});

for (const name of skillNames) {
  const file = join(skillsDirectory, name, "SKILL.md");

  test(`skills/${name}/SKILL.md has valid frontmatter and a bounded size`, () => {
    expect(existsSync(file), `skills/${name} needs a SKILL.md`).toBe(true);
    const text = readFileSync(file, "utf8");
    const { frontmatter } = readSkillFile(text);
    expect(frontmatter, "frontmatter between --- lines").toBeTypeOf("object");
    // `summary` is the optional short line the AGENTS.md index shows (tooling/kit/agents-index.mjs).
    expect(
      Object.keys(frontmatter)
        .filter((key) => key !== "summary")
        .sort(),
    ).toEqual(["description", "name"]);
    if (frontmatter.summary !== undefined) {
      expect(frontmatter.summary).toBeTypeOf("string");
      expect(frontmatter.summary.length).toBeLessThanOrEqual(40);
    }
    expect(frontmatter.name).toBe(name);
    expect(frontmatter.description).toBeTypeOf("string");
    expect(frontmatter.description.length).toBeGreaterThan(0);
    expect(frontmatter.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARACTERS);
    // A description says when to use the skill and when not to.
    expect(frontmatter.description).toMatch(/\bUse (when|in)\b/);
    expect(frontmatter.description).toMatch(/\bNot for\b/);
    expect(text.trimEnd().split("\n").length).toBeLessThanOrEqual(MAX_SKILL_LINES);
    expect(text).toMatch(/^## Done when$/m);
    expect(text).toMatch(/^## Never$/m);
  });

  test(`skills/${name}/SKILL.md names only repository paths and links that exist`, () => {
    const { body } = readSkillFile(readFileSync(file, "utf8"));
    // The kit's reference site is not in an app made from the kit (copier.yml leaves it out), but
    // the skills point at its pages, so those paths are only checked where the site is.
    const missingPaths = findMentionedRepositoryPaths(body).filter(
      (path) => !existsSync(join(root, path)) && (inKit || !path.startsWith("apps/reference")),
    );
    expect(missingPaths, "paths in backticks that do not exist").toEqual([]);
    const missingLinks = findRelativeLinkTargets(body).filter(
      (target) =>
        !existsSync(resolve(dirname(file), target)) &&
        (inKit || !resolve(dirname(file), target).startsWith(join(root, "apps/reference"))),
    );
    expect(missingLinks, "relative links that do not resolve").toEqual([]);
  });
}

test("the skills that change an app tell the agent to keep it upgradable, and that only the person approves a detach", () => {
  for (const name of ["new-app", "align-app", "add-page", "add-resource"]) {
    const text = readFileSync(join(skillsDirectory, name, "SKILL.md"), "utf8");
    expect(text, `${name} runs the upgrade check`).toContain("vp run kit:upstream-check");
    expect(text, `${name} links the extension points`).toContain("docs/upgrades.md");
    expect(text, `${name} says to take a kit change to the kit`).toMatch(/take it to the kit/i);
    expect(text, `${name} says to ask the person`).toMatch(/ask the person/i);
    expect(text, `${name} names the detach command`).toContain(
      'vp run kit:detach -- --approved-by "<their name>" --reason "<one line>"',
    );
    expect(text, `${name} says never to detach on its own`).toMatch(
      /Never detach on your own judgement or to make a check pass/,
    );
    expect(text, `${name} says detaching needs the person's express approval`).toMatch(
      /express approval|expressly approved/,
    );
  }
});

test("path and link extraction ignores placeholders, globs and commands", () => {
  const body =
    "`apps/web/worker/entry.ts` `apps/<app>/x.ts` `migrations/9001_*` `vp run docs/x` " +
    "`docs/baseline.md#events` `packages/ui/src/index.ts:12` [a](../../docs/a.md#b) [b](https://x.test/y)";
  expect(findMentionedRepositoryPaths(body)).toEqual([
    "apps/web/worker/entry.ts",
    "docs/baseline.md",
    "packages/ui/src/index.ts",
  ]);
  expect(findRelativeLinkTargets(body)).toEqual(["../../docs/a.md"]);
});
