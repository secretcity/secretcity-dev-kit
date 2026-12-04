// Generates the kit app's agent-readable files in apps/web/public from the site map and the kit guide.
//   node tooling/kit/generate-agent-docs.mjs           write every output
//   node tooling/kit/generate-agent-docs.mjs --check   fail if any is stale
//
// Outputs:
//   apps/web/public/index.md       the Home edition: the kit guide (rules, skills, prompts, limits) and the site map
//   apps/web/public/llms.txt       the index in the llmstxt.org format: H1, a summary, H2 sections of links
//   apps/web/public/llms-full.txt  every page's Markdown edition in site-map order, front matter stripped
//
// The other editions (guides.md, patterns/charts.md and so on) are written by hand beside their
// pages; this generator reads them and fails when a page with `markdown: true` has none.
//
// It imports the plain-data TypeScript files directly: Node strips their types.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SECTION_TITLES, SITE_MAP, pageFor, pagesIn } from "../../apps/web/src/lib/site-map.ts";
import {
  DELIVERY_STEPS,
  KIT_CONSTRAINTS,
  KIT_RULES,
  KIT_STACK,
  KIT_SUMMARY,
  READ_FIRST,
  REPOSITORY_URL,
  RULES_SOURCES,
  SKILLS,
  STARTER_PROMPTS,
  UNKNOWN_PATH_NOTE,
} from "../../apps/web/src/lib/kit-guide.ts";

const root = new URL("../../", import.meta.url);
const publicDirectory = "apps/web/public";

/** The Markdown file a page's edition lives in, relative to the web root: `/` is `/index.md`. */
export function editionPath(path) {
  return path === "/" ? "/index.md" : `${path}.md`;
}

/** Splits an edition into its front matter text and its body. */
export function splitFrontMatter(text) {
  const match = /^---\n([\s\S]*?)\n---\n+([\s\S]*)$/.exec(text);
  return match ? { frontMatter: match[1], body: match[2] } : { frontMatter: "", body: text };
}

/** The `source` list of an edition's front matter. */
export function sourceOf(frontMatter) {
  const lines = frontMatter.split("\n");
  const start = lines.findIndex((line) => line === "source:");
  if (start < 0) return [];
  const found = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^ {2}- (.+)$/.exec(line);
    if (!item) break;
    found.push(item[1]);
  }
  return found;
}

function readEdition(path, read) {
  const file = `${publicDirectory}${editionPath(path)}`;
  const text = read(file);
  if (text === undefined) {
    throw new Error(
      `The page ${path} has "markdown: true" in apps/web/src/lib/site-map.ts but ${file} does not exist. Write its edition (front matter, then the page's sections as H2 headings).`,
    );
  }
  return text;
}

const rowOf = (cells) => `| ${cells.join(" | ")} |`;

function homeEdition(read) {
  const lines = [
    "---",
    "title: Home",
    `description: ${pageFor("/").description}`,
    "path: /",
    `section: ${SECTION_TITLES.start}`,
    "source:",
    "  - AGENTS.md",
    "  - docs/baseline.md",
    "  - docs/design-system.md",
    "  - apps/web/src/lib/kit-guide.ts",
    "  - apps/web/src/pages/home-page.tsx",
    "skill: new-app",
    "---",
    "",
    "# secretcity dev kit",
    "",
    KIT_SUMMARY,
    "",
    KIT_STACK,
    "",
    "Every change takes this path:",
    "",
    ...DELIVERY_STEPS.map(
      (step, index) => `${index + 1}. ${step.name}: ${step.role}. (${step.word})`,
    ),
    "",
    "## The rules",
    "",
    `${KIT_RULES.length} rules that never change. ${RULES_SOURCES}`,
    "",
    rowOf(["Rule", "Checked by", "Lives in"]),
    rowOf(["---", "---", "---"]),
    ...KIT_RULES.map((rule) =>
      rowOf([
        rule.rule,
        [...rule.checks.map((check) => `${check.id}: ${check.enforces}.`), rule.review]
          .filter(Boolean)
          .join(" "),
        `\`${rule.file}\``,
      ]),
    ),
    "",
    "## Start",
    "",
    "Paste one into your coding agent. Replace what is in angle brackets.",
    "",
  ];
  for (const item of STARTER_PROMPTS) {
    lines.push(
      `### ${item.title}`,
      "",
      `Skill: ${item.skills.map((skill) => `\`${skill}\``).join(", then ")}`,
      "",
      "```text",
      item.prompt,
      "```",
      "",
    );
  }
  lines.push(
    "## Skills",
    "",
    `${SKILLS.length} skills. Load the one that matches the task before you start; each has a done-check.`,
    "",
    rowOf(["Skill", "Load it to"]),
    rowOf(["---", "---"]),
    ...SKILLS.map((skill) => rowOf([`\`${skill.name}\``, skill.loadTo])),
    "",
    "## Patterns",
    "",
    "Pages to copy from. Open the one that answers your question, then copy its file.",
    "",
  );
  for (const section of ["patterns", "blocks"]) {
    for (const page of pagesIn(section)) {
      const edition = splitFrontMatter(readEdition(page.path, read));
      const file = sourceOf(edition.frontMatter)[0];
      lines.push(
        `- [${page.title}](${editionPath(page.path)}) (\`${page.path}\`): ${page.description}${file ? ` Copy \`${file}\`.` : ""}`,
      );
    }
  }
  lines.push("", "## What the platform does not do", "");
  for (const item of KIT_CONSTRAINTS) lines.push(`- **${item.title}.** ${item.text}`);
  lines.push(
    "",
    "## For agents",
    "",
    "Markdown for every guide and pattern page, written for agents.",
    "",
    "- `/llms.txt`: the index, in the llms.txt format",
    "- `/llms-full.txt`: every page in one file",
    "- `/index.md`: this page; any other page is its path with `.md`, for example `/guides/colour.md`",
    "",
    UNKNOWN_PATH_NOTE,
    "",
    "Read these repository files first:",
    "",
    ...READ_FIRST.map((item) => `- \`${item.file}\`: ${item.note}`),
  );
  return `${lines.join("\n")}\n`;
}

const skillUrl = (name) => `${REPOSITORY_URL}/blob/main/skills/${name}/SKILL.md`;

function llmsTxt() {
  const link = (title, url, note) => `- [${title}](${url}): ${note}`;
  const pages = (section) =>
    pagesIn(section)
      .filter((page) => page.markdown)
      .map((page) => link(page.title, editionPath(page.path), page.description));
  return `${[
    "# secretcity dev kit",
    "",
    `> ${KIT_SUMMARY} ${KIT_STACK}`,
    "",
    "Every page here has a Markdown edition: a page's path with `.md`. The rules that never change are in AGENTS.md; run `vp run ready` before you hand back and never deploy or merge.",
    "",
    UNKNOWN_PATH_NOTE,
    "",
    "## Start here",
    "",
    link(
      "Home",
      "/index.md",
      "What the kit is, the rules, the starter prompts, the skills and the patterns",
    ),
    link(
      "AGENTS.md",
      `${REPOSITORY_URL}/blob/main/AGENTS.md`,
      "The rules that never change and the skills table",
    ),
    link(
      "Baseline",
      `${REPOSITORY_URL}/blob/main/docs/baseline.md`,
      "The contract every app keeps, rule by rule",
    ),
    link(
      "Design system",
      `${REPOSITORY_URL}/blob/main/docs/design-system.md`,
      "Tokens, components and the pattern pages to copy",
    ),
    link("All pages in one file", "/llms-full.txt", "Every edition below, concatenated"),
    "",
    `## ${SECTION_TITLES.guides}`,
    "",
    ...pages("guides"),
    "",
    `## ${SECTION_TITLES.patterns}`,
    "",
    ...pages("patterns"),
    "",
    `## ${SECTION_TITLES.blocks}`,
    "",
    ...pages("blocks"),
    "",
    "## Skills",
    "",
    ...SKILLS.map((skill) => link(skill.name, skillUrl(skill.name), skill.loadTo)),
    "",
    "## Starter prompts",
    "",
    link(
      "Starter prompts",
      "/index.md#start",
      `${STARTER_PROMPTS.length} prompts to paste into a coding agent: ${STARTER_PROMPTS.map(
        (item) => `${item.title} (${item.skills.map((skill) => `\`${skill}\``).join(", then ")})`,
      ).join("; ")}`,
    ),
  ].join("\n")}\n`;
}

/** One edition for `llms-full.txt`: its body, with a line under the H1 that says what the page is. */
function fullEntry(text) {
  const { frontMatter, body } = splitFrontMatter(text);
  const field = (name) => new RegExp(`^${name}: (.*)$`, "m").exec(frontMatter)?.[1];
  const [heading, ...rest] = body.trim().split("\n");
  const [copy, ...also] = sourceOf(frontMatter).map((file) => `\`${file}\``);
  const identity = `Path: \`${field("path")}\`. Copy: ${copy}.${also.length > 0 ? ` Also read: ${also.join(", ")}.` : ""} Skill: \`${field("skill")}\`.`;
  return [heading, "", identity, ...rest].join("\n");
}

function llmsFullTxt(editions) {
  return `${editions.map(fullEntry).join("\n\n")}\n`;
}

/**
 * Every generated output as [path relative to the repository, contents]. `read` returns a file's
 * text by repository-relative path, or undefined when it is missing (tests pass their own).
 */
export function renderOutputs(
  read = (file) => {
    const url = new URL(file, root);
    return existsSync(url) ? readFileSync(url, "utf8") : undefined;
  },
) {
  const home = homeEdition(read);
  const editions = SITE_MAP.filter((page) => page.markdown).map((page) =>
    page.path === "/" ? home : readEdition(page.path, read),
  );
  return [
    [`${publicDirectory}/index.md`, home],
    [`${publicDirectory}/llms.txt`, llmsTxt()],
    [`${publicDirectory}/llms-full.txt`, llmsFullTxt(editions)],
  ];
}

function run() {
  const outputs = renderOutputs();
  if (process.argv.includes("--check")) {
    const stale = outputs.filter(([file, text]) => {
      const url = new URL(file, root);
      return !existsSync(url) || readFileSync(url, "utf8") !== text;
    });
    if (stale.length > 0) {
      console.error(
        `Stale agent docs: ${stale.map(([file]) => file).join(", ")}. Run \`vp run agent-docs:generate\` and commit the result.`,
      );
      process.exit(1);
    }
    console.log("Agent docs match the site map and the kit guide.");
    return;
  }
  for (const [file, text] of outputs) writeFileSync(new URL(file, root), text);
  console.log("Wrote index.md, llms.txt and llms-full.txt in apps/web/public.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
