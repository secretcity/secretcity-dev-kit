import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";
import { SITE_MAP } from "../../apps/web/src/lib/site-map.ts";
import { KIT_RULES, SKILLS, STARTER_PROMPTS } from "../../apps/web/src/lib/kit-guide.ts";
import { editionPath, renderOutputs, sourceOf, splitFrontMatter } from "./generate-agent-docs.mjs";

// A deployed address, or an email address outside the example domains, has no place in a public edition.
const INTERNAL_HOSTNAME = /workers\.dev|\.cloudflare\.dev|@(?!example\.)[a-z0-9-]+\.[a-z]/i;

const root = fileURLToPath(new URL("../../", import.meta.url));
const read = (file) => (existsSync(root + file) ? readFileSync(root + file, "utf8") : undefined);
const outputs = Object.fromEntries(renderOutputs());

test("the committed agent docs match the generator (vp run agent-docs:generate)", () => {
  for (const [file, text] of Object.entries(outputs)) expect(read(file), file).toBe(text);
});

test("an edition path is the page path with .md, and Home is index.md", () => {
  expect(editionPath("/")).toBe("/index.md");
  expect(editionPath("/guides/colour")).toBe("/guides/colour.md");
  expect(editionPath("/kumo")).toBe("/kumo.md");
});

test("a page with markdown: true and no edition fails with the file to write", () => {
  const missing = (file) => (file.endsWith("/charts.md") ? undefined : read(file));
  expect(() => renderOutputs(missing)).toThrow(/patterns\/charts\.md does not exist/);
});

test("llms.txt is H1, a blockquote summary, then H2 sections of link lines", () => {
  const text = outputs["apps/web/public/llms.txt"];
  const lines = text.trimEnd().split("\n");
  expect(lines[0]).toBe("# secretcity dev kit");
  expect(lines[2]).toMatch(/^> .+/);
  const sections = lines.filter((line) => line.startsWith("## "));
  expect(sections).toEqual([
    "## Start here",
    "## Guides",
    "## Patterns",
    "## Building blocks",
    "## Skills",
    "## Starter prompts",
  ]);
  for (const line of lines.filter((candidate) => candidate.startsWith("- "))) {
    expect(line, line).toMatch(/^- \[[^\]]+\]\([^)\s]+\): .+/);
  }
});

test("every relative link in llms.txt is a file in apps/web/public", () => {
  const links = [...outputs["apps/web/public/llms.txt"].matchAll(/\]\((\/[^)#]+)/g)].map(
    (match) => match[1],
  );
  expect(links.length).toBeGreaterThan(10);
  for (const link of links) {
    const file = `apps/web/public${link}`;
    expect(file in outputs || existsSync(root + file), link).toBe(true);
  }
});

test("llms.txt links every page with an edition once, and every skill to the public repository", () => {
  const text = outputs["apps/web/public/llms.txt"];
  for (const page of SITE_MAP.filter((entry) => entry.markdown && entry.path !== "/")) {
    expect(text.split(`(${editionPath(page.path)})`).length - 1, page.path).toBe(1);
  }
  for (const skill of SKILLS) {
    expect(text).toContain(
      `https://github.com/secretcity/secretcity-dev-kit/blob/main/skills/${skill.name}/SKILL.md`,
    );
  }
});

test("llms-full.txt holds every edition in site-map order without front matter", () => {
  const text = `\n${outputs["apps/web/public/llms-full.txt"]}`;
  expect(text).not.toMatch(/^---$/m);
  let from = 0;
  for (const page of SITE_MAP.filter((entry) => entry.markdown)) {
    const file = `apps/web/public${editionPath(page.path)}`;
    const heading = splitFrontMatter(outputs[file] ?? read(file)).body.split("\n")[0];
    const at = text.indexOf(`\n${heading}\n`, from);
    expect(at, heading).toBeGreaterThanOrEqual(from);
    from = at + 1;
  }
});

test("index.md carries every skill and every starter prompt, and no internal hostname", () => {
  const text = outputs["apps/web/public/index.md"];
  for (const skill of SKILLS) expect(text).toContain(`\`${skill.name}\``);
  for (const prompt of STARTER_PROMPTS) expect(text).toContain(prompt.prompt);
});

test("no output, llms.txt and llms-full.txt included, names an internal hostname", () => {
  expect(Object.keys(outputs).map((file) => file.split("/").pop())).toEqual([
    "index.md",
    "llms.txt",
    "llms-full.txt",
  ]);
  for (const [file, text] of Object.entries(outputs)) {
    expect(text, file).not.toMatch(INTERNAL_HOSTNAME);
  }
});

test("llms.txt has one Starter prompts entry that names every prompt and its skills", () => {
  const text = outputs["apps/web/public/llms.txt"];
  expect(text.split("(/index.md#start)").length - 1).toBe(1);
  for (const prompt of STARTER_PROMPTS) {
    expect(text).toContain(
      `${prompt.title} (${prompt.skills.map((s) => `\`${s}\``).join(", then ")})`,
    );
  }
  expect(text).toContain("answers with the app's HTML page");
  expect(outputs["apps/web/public/index.md"]).toContain("answers with the app's HTML page");
});

test("llms-full.txt names each page's path, the file to copy and its skill under the H1", () => {
  const text = outputs["apps/web/public/llms-full.txt"];
  for (const page of SITE_MAP.filter((entry) => entry.markdown)) {
    const file = `apps/web/public${editionPath(page.path)}`;
    const { frontMatter, body } = splitFrontMatter(outputs[file] ?? read(file));
    const [first] = sourceOf(frontMatter);
    const skill = /^skill: (.*)$/m.exec(frontMatter)?.[1];
    const heading = body.split("\n")[0];
    expect(text, page.path).toContain(`${heading}\n\nPath: \`${page.path}\`. Copy: \`${first}\`.`);
    expect(text, page.path).toContain(`Skill: \`${skill}\`.`);
  }
});

test("sourceOf reads the source list of front matter", () => {
  expect(sourceOf("title: x\nsource:\n  - a/b.ts\n  - c.md\nskill: y")).toEqual(["a/b.ts", "c.md"]);
});

test("every repository path an edition names, and every source it lists, exists", () => {
  for (const page of SITE_MAP.filter((entry) => entry.markdown)) {
    const file = `apps/web/public${editionPath(page.path)}`;
    const text = outputs[file] ?? read(file);
    const { frontMatter } = splitFrontMatter(text);
    const named = [...text.matchAll(/`([^`\s]+)`/g)]
      .map((match) => match[1])
      .filter((span) => /^(apps|packages|docs|tooling|skills|migrations)\/|^AGENTS\.md$/.test(span))
      .filter((span) => !/[<>*{}$]/.test(span))
      .map((span) => span.replace(/[#:].*$/, "").replace(/[.,;]+$/, ""));
    for (const path of [...named, ...sourceOf(frontMatter)]) {
      expect(existsSync(root + path), `${file}: ${path}`).toBe(true);
    }
  }
});

/** The value names `packages/ui/src/index.ts` exports. */
function uiExports() {
  const source = read("packages/ui/src/index.ts") ?? "";
  const names = new Set();
  for (const match of source.matchAll(/export (type )?\{([^}]*)\} from/g)) {
    if (match[1]) continue;
    for (const item of match[2].split(",")) {
      const name = item.trim().replace(/^type\s+/, "");
      if (name && !item.trim().startsWith("type ")) names.add(name.split(/\s+as\s+/).pop());
    }
  }
  return names;
}

const editionTexts = () =>
  SITE_MAP.filter((entry) => entry.markdown).map((page) => {
    const file = `apps/web/public${editionPath(page.path)}`;
    return [file, outputs[file] ?? read(file)];
  });

test("every component an edition lists is an export of @secretcity/ui", () => {
  const exported = uiExports();
  expect(exported.has("LineChart")).toBe(true);
  for (const [file, text] of editionTexts()) {
    const line = /^Components from `@secretcity\/ui`: (.*)\.$/m.exec(text)?.[1];
    if (line === undefined) continue;
    const names = [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
    expect(names.length, file).toBeGreaterThan(0);
    for (const name of names) expect(exported.has(name), `${file}: ${name}`).toBe(true);
  }
});

test("no edition repeats the same components line as another", () => {
  const lines = editionTexts().map(
    ([, text]) => /^Components from `@secretcity\/ui`: .*$/m.exec(text)?.[0],
  );
  const present = lines.filter(Boolean);
  expect(new Set(present).size).toBe(present.length);
});

test("every baseline rule an edition or the kit guide names is in docs/baseline.md or docs/delivery.md", () => {
  const rules = `${read("docs/baseline.md")}\n${read("docs/delivery.md")}`;
  const named = new Set();
  const collect = (text) => {
    for (const match of text.matchAll(/BL-\d{3}/g)) named.add(match[0]);
  };
  for (const [, text] of editionTexts()) collect(text);
  for (const rule of KIT_RULES) {
    collect(rule.rule);
    for (const check of rule.checks) collect(`${check.id} ${check.enforces}`);
  }
  for (const text of Object.values(outputs)) collect(text);
  expect(named.size).toBeGreaterThan(3);
  for (const id of named) expect(rules, id).toContain(`| ${id} `);
});

test("every skill an edition or output names has a folder under skills/", () => {
  const folders = new Set(readdirSync(new URL("skills/", `file://${root}`)));
  const named = new Set();
  for (const [file, text] of [...editionTexts(), ...Object.entries(outputs)]) {
    const field = /^skill: (.*)$/m.exec(text)?.[1];
    if (field) named.add([file, field]);
    for (const match of text.matchAll(/skills\/([a-z-]+)\/SKILL\.md/g)) named.add([file, match[1]]);
  }
  expect(named.size).toBeGreaterThan(5);
  for (const [file, name] of named) expect(folders.has(name), `${file}: ${name}`).toBe(true);
});
