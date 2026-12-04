import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { parseRuleBlock } from "@secretcity/baseline-check/upgradability";
import {
  clip,
  collectEntries,
  KIT_ONLY_DOCS,
  MAX_AGENTS_BYTES,
  readDoc,
  readSkill,
  runAgentsIndex,
} from "./agents-index.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const folders = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A copy of this tree's AGENTS.md, docs and skills in a temporary folder (with copier.yml and service.yaml for llms.txt). */
function copyTree() {
  const folder = mkdtempSync(join(tmpdir(), "agents-index-"));
  folders.push(folder);
  for (const path of ["AGENTS.md", "docs", "skills"]) {
    cpSync(join(root, path), join(folder, path), {
      recursive: true,
      dereference: true,
      // An app's own docs would collide by name (on a case-insensitive disk) with the files these tests add.
      filter: (source) => !source.endsWith(join("docs", "app")),
    });
  }
  writeFileSync(join(folder, "copier.yml"), "");
  writeFileSync(join(folder, "service.yaml"), 'repository: o/kit\nbrand:\n  name: "Kit"\n');
  return folder;
}

const run = (folder, argv) => {
  const out = [];
  const err = [];
  const exitCode = runAgentsIndex({
    root: folder,
    argv,
    write: (line) => out.push(line),
    warn: (line) => err.push(line),
  });
  return { exitCode, out: out.join("\n"), err: err.join("\n") };
};

describe("the docs and skills index", () => {
  test("the committed AGENTS.md and llms.txt match the docs and skills, and AGENTS.md is under the limit", () => {
    const result = run(root, ["--check"]);
    expect(result.err).toBe("");
    expect(result.exitCode).toBe(0);
    expect(Buffer.byteLength(readFileSync(join(root, "AGENTS.md"), "utf8"))).toBeLessThanOrEqual(
      MAX_AGENTS_BYTES,
    );
  });

  test("every doc and every skill appears in AGENTS.md, and in llms.txt where the kit has one", () => {
    const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
    const { docs, skills } = collectEntries(root);
    expect(docs.length).toBeGreaterThan(0);
    expect(skills.length).toBeGreaterThan(0);
    for (const { path } of [...docs, ...skills].filter(
      ({ path }) => !KIT_ONLY_DOCS.includes(path),
    )) {
      expect(agents, `AGENTS.md must link ${path}`).toContain(`](${path})`);
    }
    let llms;
    try {
      llms = readFileSync(join(root, "llms.txt"), "utf8");
    } catch {
      return; // an app made from the kit has no llms.txt
    }
    expect(llms).toMatch(/^# .+\n\n> .+\n/);
    for (const { path } of [...docs, ...skills]) {
      expect(llms, `llms.txt must link ${path}`).toMatch(
        new RegExp(`\\]\\(https://github\\.com/[^/]+/[^/]+/blob/main/${path}\\)`),
      );
    }
    expect(llms).not.toMatch(/\]\((?!https:\/\/)/);
  });

  test("drift is detected and the message names the command to run", () => {
    const folder = copyTree();
    expect(run(folder, []).exitCode).toBe(0);
    expect(run(folder, ["--check"]).exitCode).toBe(0);
    writeFileSync(
      join(folder, "docs", "extra.md"),
      "# Extra\n\nA page the index has not seen yet.\n",
    );
    const stale = run(folder, ["--check"]);
    expect(stale.exitCode).toBe(1);
    expect(stale.err).toContain("vp run agents:generate");
    expect(run(folder, []).exitCode).toBe(0);
    expect(run(folder, ["--check"]).exitCode).toBe(0);
    expect(readFileSync(join(folder, "AGENTS.md"), "utf8")).toContain("(docs/extra.md)");
    // A hand edit inside the markers is drift too.
    const agents = readFileSync(join(folder, "AGENTS.md"), "utf8");
    writeFileSync(join(folder, "AGENTS.md"), agents.replace("## Docs", "## Docs (edited)"));
    expect(run(folder, ["--check"]).exitCode).toBe(1);
  });

  test("an app's own docs in docs/app are indexed", () => {
    const folder = copyTree();
    mkdirSync(join(folder, "docs", "app"), { recursive: true });
    writeFileSync(join(folder, "docs", "app", "notes.md"), "# Notes\n\nThe app's own notes.\n");
    expect(run(folder, []).exitCode).toBe(0);
    expect(readFileSync(join(folder, "AGENTS.md"), "utf8")).toContain("(docs/app/notes.md)");
  });

  test("a stale llms.txt is drift", () => {
    const folder = copyTree();
    run(folder, []);
    writeFileSync(join(folder, "llms.txt"), "# stale\n");
    const stale = run(folder, ["--check"]);
    expect(stale.exitCode).toBe(1);
    expect(stale.err).toContain("llms.txt");
  });

  test("AGENTS.md over the size limit fails with what to trim, and is not written", () => {
    const folder = copyTree();
    const long = Array.from({ length: 60 }, (_, n) => `# Page ${n}\n\nA page.\n`);
    long.forEach((text, n) => writeFileSync(join(folder, "docs", `page-${n}.md`), text));
    const before = readFileSync(join(folder, "AGENTS.md"), "utf8");
    const result = run(folder, []);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain(`the limit is ${MAX_AGENTS_BYTES}`);
    expect(result.err).toContain("docs/app");
    expect(result.err).toContain("summar");
    expect(readFileSync(join(folder, "AGENTS.md"), "utf8")).toBe(before);
  });

  test("a doc without a summary fails with a clear message", () => {
    const folder = copyTree();
    writeFileSync(join(folder, "docs", "empty.md"), "# Empty\n\n## Only a heading\n");
    const result = run(folder, []);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("docs/empty.md");
    expect(result.err).toContain("no summary");
    expect(() => readDoc("docs/x.md", "no title here\n")).toThrow(/no title/);
  });

  test("a doc takes its summary from front matter or a comment under the title", () => {
    expect(readDoc("a.md", "---\nsummary: From front matter.\n---\n# T\n\nBody.\n").summary).toBe(
      "From front matter.",
    );
    expect(readDoc("a.md", "# T\n\n<!-- summary: From a comment -->\n\nBody.\n").summary).toBe(
      "From a comment",
    );
    expect(readDoc("a.md", "# T\n\nFirst [link](x.md) sentence. Second one.\n").summary).toBe(
      "First link sentence",
    );
  });

  test("a long summary is cut at a natural break and never leaves code open", () => {
    expect(clip("Short one")).toBe("Short one");
    expect(clip("Adds a UI page or component to a web app using the AppFrame and Kumo")).toBe(
      "Adds a UI page or component to a web app",
    );
    const cut = clip("Run `vp run something-very-long-indeed` before every single change you make");
    expect((cut.match(/`/g) ?? []).length % 2).toBe(0);
  });

  test("the stay-upgradable rule block is untouched by the generator", () => {
    const folder = copyTree();
    const before = parseRuleBlock(readFileSync(join(folder, "AGENTS.md"), "utf8"));
    expect(before.state).toBe("present");
    writeFileSync(join(folder, "docs", "extra.md"), "# Extra\n\nA page.\n");
    expect(run(folder, []).exitCode).toBe(0);
    const after = parseRuleBlock(readFileSync(join(folder, "AGENTS.md"), "utf8"));
    expect(after.state).toBe("present");
    expect(after.text).toBe(before.text);
    // And the text outside the markers is byte for byte what it was.
    const outside = (text) =>
      text.replace(/<!-- agents-index:begin[\s\S]*?<!-- agents-index:end -->/, "");
    expect(outside(readFileSync(join(folder, "AGENTS.md"), "utf8"))).toBe(
      outside(readFileSync(join(root, "AGENTS.md"), "utf8")),
    );
  });

  test("a tree without the markers fails and says where they go", () => {
    const folder = copyTree();
    writeFileSync(join(folder, "AGENTS.md"), "# Rules\n");
    const result = run(folder, []);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("agents-index:begin");
  });

  test("in an app (no copier.yml) only AGENTS.md is written", () => {
    const folder = copyTree();
    rmSync(join(folder, "copier.yml"));
    expect(run(folder, []).exitCode).toBe(0);
    expect(readdirSync(folder)).not.toContain("llms.txt");
    mkdirSync(join(folder, "docs", "app"), { recursive: true });
    expect(run(folder, ["--check"]).exitCode).toBe(0);
  });
  test("the kit's own AGENTS.md leaves apps at least 1 KB", () => {
    if (!existsSync(join(root, "copier.yml"))) return; // an app made from the kit has its own docs in it
    const bytes = Buffer.byteLength(readFileSync(join(root, "AGENTS.md"), "utf8"));
    expect(bytes, "the kit's AGENTS.md must stay at 7168 bytes or less").toBeLessThanOrEqual(7168);
  });

  test("a title or summary with comment syntax or marker text is refused, naming the file", () => {
    for (const bad of [
      "x <!-- y",
      "x --> y",
      "x agents-index y",
      "x <!-- agents-index:end --> y",
    ]) {
      expect(() =>
        readDoc("docs/app/bad.md", `---\nsummary: "${bad}"\n---\n# T\n\nBody.\n`),
      ).toThrow(/docs\/app\/bad\.md/);
      expect(() => readDoc("docs/app/bad.md", `# ${bad}\n\nBody.\n`)).toThrow(/docs\/app\/bad\.md/);
    }
    expect(() =>
      readSkill(
        "skills/x/SKILL.md",
        "---\nname: x\ndescription: Does a thing <!-- end. Use when. Not for.\n---\n",
      ),
    ).toThrow(/skills\/x\/SKILL\.md/);
  });

  test("a title or summary naming the rule block is refused with the word to reword", () => {
    for (const bad of [
      "How we stay upgradable",
      "Stay-Upgradable notes",
      "the kit-rule block",
      "STAY  UPGRADABLE",
    ]) {
      expect(() => readDoc("docs/app/up.md", `# ${bad}\n\nBody.\n`)).toThrow(/Reword it/);
      expect(() => readDoc("docs/app/up.md", `# T\n\n${bad}.\n`)).toThrow(/docs\/app\/up\.md/);
    }
  });

  test("brackets in a title are escaped", () => {
    expect(readDoc("a.md", "# A [b](c) d]\n\nBody.\n").title).toBe("A b d\\]");
    expect(readDoc("a.md", "# A [b] c\n\nBody.\n").title).toBe("A \\[b\\] c");
  });

  test("only the comment directly under the title counts, and it beats front matter", () => {
    const fenced = "# T\n\nReal one.\n\n```md\n<!-- summary: Example -->\n```\n";
    expect(readDoc("a.md", fenced).summary).toBe("Real one");
    const later = "# T\n\nReal one.\n\n<!-- summary: Later -->\n";
    expect(readDoc("a.md", later).summary).toBe("Real one");
    const both =
      "---\nsummary: From front matter\n---\n# T\n\n<!-- summary: From the comment -->\n";
    expect(readDoc("a.md", both).summary).toBe("From the comment");
  });

  test("a skill may give a short summary; without one the first sentence of its description is used", () => {
    const base = "---\nname: x\ndescription: Does a thing well. Use when asked. Not for others.\n";
    expect(readSkill("skills/x/SKILL.md", `${base}summary: Do a thing\n---\n`).summary).toBe(
      "Do a thing",
    );
    expect(readSkill("skills/x/SKILL.md", `${base}---\n`).summary).toBe("Does a thing well");
  });

  test("a CRLF AGENTS.md keeps its line endings and the text outside the markers", () => {
    const folder = copyTree();
    const crlf = readFileSync(join(folder, "AGENTS.md"), "utf8").replaceAll("\n", "\r\n");
    writeFileSync(join(folder, "AGENTS.md"), crlf);
    writeFileSync(join(folder, "docs", "extra.md"), "# Extra\n\nA page.\n");
    expect(run(folder, []).exitCode).toBe(0);
    const after = readFileSync(join(folder, "AGENTS.md"), "utf8");
    expect(after.replaceAll("\r\n", "")).not.toContain("\n");
    const outside = (text) =>
      text.replace(/<!-- agents-index:begin[\s\S]*?<!-- agents-index:end -->/, "");
    expect(outside(after)).toBe(outside(crlf));
    expect(run(folder, ["--check"]).exitCode).toBe(0);
  });

  test("the messages read correctly", () => {
    const folder = copyTree();
    run(folder, []);
    expect(run(folder, ["--check"]).out).toMatch(/AGENTS\.md and llms\.txt match the docs/);
    writeFileSync(join(folder, "docs", "extra.md"), "# Extra\n\nA page.\n");
    expect(run(folder, ["--check"]).err).toMatch(/AGENTS\.md and llms\.txt no longer match/);
    run(folder, []);
    rmSync(join(folder, "copier.yml"));
    expect(run(folder, ["--check"]).out).toMatch(/AGENTS\.md matches the docs/);
  });
  test("a backslash in a title is escaped before the brackets, and every index destination is a plain safe path", () => {
    expect(readDoc("a.md", "# Notes\\](x) [y\n\nBody.\n").title).toBe("Notes\\\\\\](x) \\[y");
    const folder = copyTree();
    run(folder, []);
    const agents = readFileSync(join(folder, "AGENTS.md"), "utf8");
    const index = agents.slice(agents.indexOf("<!-- agents-index:begin"));
    const links = [...index.matchAll(/\]\(([^)]*)\)/g)].map((match) => match[1]);
    expect(links.length).toBeGreaterThan(20);
    for (const link of links) expect(link).toMatch(/^[a-z0-9/.-]+$/i);
  });

  test("a file or folder name outside lowercase letters, digits and hyphens is refused, naming it", () => {
    for (const name of ["Zed.md", "a_b.md", "a b.md", "a)b.md", "-x.md"]) {
      const folder = copyTree();
      mkdirSync(join(folder, "docs", "app"), { recursive: true });
      writeFileSync(join(folder, "docs", "app", name), "# Notes\n\nBody.\n");
      const result = run(folder, []);
      expect(result.exitCode, name).toBe(1);
      expect(result.err).toContain(`docs/app/${name}`);
      expect(result.err).toContain("Rename");
    }
    const folder = copyTree();
    mkdirSync(join(folder, "skills", "Bad_Name"));
    writeFileSync(
      join(folder, "skills", "Bad_Name", "SKILL.md"),
      "---\nname: Bad_Name\ndescription: Does a thing. Use when asked. Not for others.\n---\n",
    );
    const result = run(folder, []);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("skills/Bad_Name/SKILL.md");
  });

  test("a rendered line with a lookalike of the rule words is refused whatever field it came from", () => {
    for (const [name, text] of [
      ["stay-upgradable.md", "# Notes\n\nBody.\n"],
      ["notes.md", "# How we ｓｔａｙ upgradable\n\nBody.\n"],
      ["kit-rule.md", "# Notes\n\nBody.\n"],
      ["notes.md", "# Notes\n\n<!-- summary: the kit\u200b-rule -->\n"],
    ]) {
      const folder = copyTree();
      mkdirSync(join(folder, "docs", "app"), { recursive: true });
      writeFileSync(join(folder, "docs", "app", name), text);
      const before = readFileSync(join(folder, "AGENTS.md"), "utf8");
      const result = run(folder, []);
      expect(result.exitCode, name).toBe(1);
      expect(result.err).toContain(`docs/app/${name}`);
      expect(readFileSync(join(folder, "AGENTS.md"), "utf8")).toBe(before);
    }
  });

  test("the backstop refuses to write an AGENTS.md whose rule block would read as malformed", () => {
    const folder = copyTree();
    const agents = readFileSync(join(folder, "AGENTS.md"), "utf8");
    // Hand-written text outside the markers that already breaks the rule block is refused, not blessed.
    writeFileSync(join(folder, "AGENTS.md"), `${agents}\nNotes on the stay-upgradable rule.\n`);
    const result = run(folder, []);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("malformed");
  });
  test("an AGENTS.md that is already malformed says so, with line numbers, and does not blame the generated file", () => {
    const folder = copyTree();
    const agents = `${readFileSync(join(folder, "AGENTS.md"), "utf8")}\nWe stay upgradable.\n`;
    writeFileSync(join(folder, "AGENTS.md"), agents);
    const written = run(folder, []);
    expect(written.exitCode).toBe(1);
    expect(written.err).toContain("already malformed");
    expect(written.err).toMatch(/line \d+ looks like a marker/);
    expect(written.err).not.toContain("generated file");
    const checked = run(folder, ["--check"]);
    expect(checked.exitCode).toBe(1);
    expect(checked.err).toContain("already malformed");
    expect(checked.err).not.toContain("not written");
    expect(readFileSync(join(folder, "AGENTS.md"), "utf8")).toBe(agents);
  });

  test("a doc file with an upper-case or long extension is refused, naming it, never skipped", () => {
    for (const name of ["Runbook.MD", "runbook.Md", "runbook.markdown", "RUNBOOK.MARKDOWN"]) {
      const folder = copyTree();
      mkdirSync(join(folder, "docs", "app"), { recursive: true });
      writeFileSync(join(folder, "docs", "app", name), "# Runbook\n\nBody.\n");
      const result = run(folder, []);
      expect(result.exitCode, name).toBe(1);
      expect(result.err).toContain(`docs/app/${name}`);
    }
  });
});

describe("docs that stay in the kit", () => {
  // copier.yml and llms.txt are the kit's: an app made from it has neither.
  test.skipIf(!existsSync(join(root, "copier.yml")))(
    "KIT_ONLY_DOCS is the docs copier.yml leaves out of an app, and AGENTS.md does not list them",
    () => {
      const excluded = [
        ...readFileSync(join(root, "copier.yml"), "utf8").matchAll(
          /^\s+- (docs\/[a-z0-9-]+\.md)\s*$/gm,
        ),
      ]
        .map((match) => match[1])
        .sort();
      expect([...KIT_ONLY_DOCS].sort()).toEqual(excluded);
      const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
      for (const path of KIT_ONLY_DOCS) expect(agents).not.toContain(`](${path})`);
      expect(readFileSync(join(root, "llms.txt"), "utf8")).toContain("docs/reference-site.md");
    },
  );
});
