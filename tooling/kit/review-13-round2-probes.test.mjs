// Round 2 review probes for the docs and skills index (pull request 13): ways around the new
// refusals. Each test states what should happen; a failing test is a finding in the report.
import { afterEach, describe, expect, test } from "vite-plus/test";
import { parseRuleBlock } from "@secretcity/baseline-check/upgradability";
import { BEGIN_MARKER, END_MARKER, runAgentsIndex } from "./agents-index.mjs";
import { check, inKit, makeApp } from "./upgrade-fixture.mjs";
import { existsSync } from "node:fs";
import { join } from "node:path";

const generate = (root, argv = []) => {
  const err = [];
  const exitCode = runAgentsIndex({ root, argv, write: () => {}, warn: (line) => err.push(line) });
  return { exitCode, err: err.join("\n") };
};
const count = (text, needle) => text.split(needle).length - 1;

describe.skipIf(!inKit)("review 13 round 2: no way around the refusals", () => {
  const apps = [];
  const fresh = () => {
    const app = makeApp({ commit: true });
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });

  /** Either the generator refuses, naming the file, or the rule block still reads as present and the upstream check passes. */
  const safe = async (app, file) => {
    const result = generate(app.root);
    if (result.exitCode !== 0) {
      expect(result.err).toContain(file);
      return;
    }
    const agents = app.read("AGENTS.md");
    expect(count(agents, BEGIN_MARKER)).toBe(1);
    expect(count(agents, END_MARKER)).toBe(1);
    const block = parseRuleBlock(agents);
    expect(block.state, JSON.stringify(block.problems ?? [])).toBe("present");
    const upstream = await check(app);
    expect(upstream.err + upstream.out).not.toContain("malformed");
    expect(generate(app.root).exitCode).toBe(0);
    expect(generate(app.root, ["--check"]).exitCode).toBe(0);
  };

  const titles = {
    "zero-width space": "How we stay ​upgradable",
    "zero-width space in kit-rule": "The kit​-rule notes",
    "soft hyphen": "How we stay ­upgradable",
    "word joiner": "How we stay⁠ upgradable",
    "fullwidth letters": "How we ｓｔａｙ upgradable",
    "st ligature": "How we ﬆay upgradable",
    "non-breaking space": "How we stay upgradable",
    "fullwidth hyphen in kit-rule": "The kit－rule notes",
  };
  for (const [name, title] of Object.entries(titles)) {
    test(`a title with a ${name} lookalike of the rule words is refused or harmless`, async () => {
      const app = fresh();
      app.write("docs/app/look.md", `# ${title}\n\nOur notes.\n`);
      await safe(app, "docs/app/look.md");
    });
    test(`a summary comment with a ${name} lookalike of the rule words is refused or harmless`, async () => {
      const app = fresh();
      app.write("docs/app/look.md", `# Notes\n\n<!-- summary: ${title} -->\n\nBody.\n`);
      await safe(app, "docs/app/look.md");
    });
  }

  test("HTML entities for comment syntax are harmless", async () => {
    const app = fresh();
    app.write("docs/app/ent.md", "# Notes &lt;!-- x --&gt;\n\n<!-- summary: a &lt;!-- b -->\n");
    await safe(app, "docs/app/ent.md");
  });

  test("a marker split across the title and the summary does not form one", async () => {
    const app = fresh();
    app.write("docs/app/split.md", "# Notes <!-\n\n<!-- summary: - agents -->\n");
    await safe(app, "docs/app/split.md");
  });

  test("a doc whose file name holds the rule words is refused or harmless", async () => {
    const app = fresh();
    app.write("docs/app/stay-upgradable.md", "# Notes\n\nOur notes.\n");
    await safe(app, "docs/app/stay-upgradable.md");
  });

  test("a skill named kit-rule is refused or harmless", async () => {
    const app = fresh();
    app.write(
      "skills/kit-rule/SKILL.md",
      "---\nname: kit-rule\ndescription: Does a thing. Use when asked. Not for others.\n---\n\n# Kit rule\n",
    );
    await safe(app, "skills/kit-rule/SKILL.md");
  });

  test("a doc whose file name carries the end marker cannot break the file", async () => {
    const app = fresh();
    app.write(`docs/app/x ${END_MARKER}.md`, "# Notes\n\nOur notes.\n");
    await safe(app, "docs/app/x");
  });

  test("a title ending in a backslash cannot unescape the bracket and inject a link", () => {
    const app = fresh();
    app.write("docs/app/link.md", "# Notes\\](https://example.com/x) [x\n\nThe app's notes.\n");
    if (generate(app.root).exitCode !== 0) return;
    const agents = app.read("AGENTS.md");
    // A ] is a real bracket when an even number of backslashes stands before it.
    const real = [...agents.matchAll(/(\\*)\]\(https:\/\//g)].filter(
      (match) => match[1].length % 2 === 0,
    );
    expect(real.map((match) => match[0])).toEqual([]);
  });

  test("every link the generator writes for an app doc resolves", () => {
    const app = fresh();
    app.write("docs/app/a)b.md", "# Odd name\n\nOur notes.\n");
    if (generate(app.root).exitCode !== 0) return;
    const agents = app.read("AGENTS.md");
    const line = agents.split("\n").find((entry) => entry.includes("Odd name")) ?? "";
    const target = /\]\(([^)]+)\)/.exec(line)?.[1] ?? "";
    expect(existsSync(join(app.root, target)), target).toBe(true);
  });
});
