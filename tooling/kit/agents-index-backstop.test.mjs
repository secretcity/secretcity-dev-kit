// Probes of the index generator's output check, backstop, name rule, line breaks, CRLF and
// symlinks: each is refused naming the file with AGENTS.md untouched, or written safely.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { isNearMarker, parseRuleBlock } from "@secretcity/baseline-check/upgradability";
import { BEGIN_MARKER, END_MARKER, runAgentsIndex } from "./agents-index.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const folders = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** AGENTS.md, docs and skills of this tree in a temporary folder; `kit` adds copier.yml and service.yaml (llms.txt). */
function copyTree({ kit = false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), "agents-index-r3-"));
  folders.push(folder);
  for (const path of ["AGENTS.md", "docs", "skills"]) {
    cpSync(join(root, path), join(folder, path), {
      recursive: true,
      dereference: true,
      // An app's own docs would collide by name (on a case-insensitive disk) with the files these tests add.
      filter: (source) => !source.endsWith(join("docs", "app")),
    });
  }
  if (kit) {
    writeFileSync(join(folder, "copier.yml"), "");
    writeFileSync(join(folder, "service.yaml"), 'repository: o/kit\nbrand:\n  name: "Kit"\n');
  }
  mkdirSync(join(folder, "docs", "app"), { recursive: true });
  return folder;
}

const run = (folder, argv = []) => {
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
const count = (text, needle) => text.split(needle).length - 1;
const read = (folder, file) => readFileSync(join(folder, file), "utf8");
const listing = (folder) => readdirSync(folder, { recursive: true }).map(String).sort();

/** Refused naming `file` with AGENTS.md untouched, or written with one index block and a present rule block, and stable. */
function safe(folder, file) {
  const before = read(folder, "AGENTS.md");
  const result = run(folder);
  if (result.exitCode !== 0) {
    expect(result.err).toContain(file);
    expect(read(folder, "AGENTS.md")).toBe(before);
    return "refused";
  }
  const agents = read(folder, "AGENTS.md");
  expect(count(agents, BEGIN_MARKER)).toBe(1);
  expect(count(agents, END_MARKER)).toBe(1);
  const block = parseRuleBlock(agents);
  expect(block.state, JSON.stringify(block.problems ?? [])).toBe("present");
  expect(run(folder, ["--check"]).exitCode).toBe(0);
  return "written";
}

describe("the backstop stops the write and leaves nothing behind", () => {
  test("an AGENTS.md already malformed outside the index: refused, file byte for byte the same, no new file", () => {
    const folder = copyTree({ kit: true });
    const agents = `${read(folder, "AGENTS.md")}\nWe stay upgradable.\n`;
    writeFileSync(join(folder, "AGENTS.md"), agents);
    writeFileSync(join(folder, "docs", "app", "runbook.md"), "# Runbook\n\nOur runbook.\n");
    const files = listing(folder);
    const result = run(folder);
    expect(result.exitCode).toBe(1);
    expect(result.err).toMatch(/malformed/);
    expect(result.err).toMatch(/line \d+/);
    expect(read(folder, "AGENTS.md")).toBe(agents);
    expect(listing(folder)).toEqual(files);
  });

  test("a refused doc in kit mode writes neither AGENTS.md nor llms.txt", () => {
    const folder = copyTree({ kit: true });
    expect(run(folder).exitCode).toBe(0);
    const agents = read(folder, "AGENTS.md");
    const llms = read(folder, "llms.txt");
    writeFileSync(join(folder, "docs", "app", "good.md"), "# Good\n\nA good page.\n");
    writeFileSync(join(folder, "docs", "app", "kit-rule.md"), "# Notes\n\nBody.\n");
    expect(run(folder).exitCode).toBe(1);
    expect(read(folder, "AGENTS.md")).toBe(agents);
    expect(read(folder, "llms.txt")).toBe(llms);
  });

  test("an index block that already holds a bad line (from an older generator) is repaired, not refused", () => {
    const folder = copyTree();
    const agents = read(folder, "AGENTS.md").replace(
      END_MARKER,
      `- [How we stay upgradable](docs/app/old.md): Old\n\n${END_MARKER}`,
    );
    writeFileSync(join(folder, "AGENTS.md"), agents);
    expect(parseRuleBlock(agents).state).toBe("malformed");
    expect(run(folder).exitCode).toBe(0);
    expect(parseRuleBlock(read(folder, "AGENTS.md")).state).toBe("present");
  });

  test("a stray second end marker left after the index (the round 1 state) is refused, not compounded", () => {
    const folder = copyTree();
    const agents = `${read(folder, "AGENTS.md")}\n${END_MARKER}\n`;
    writeFileSync(join(folder, "AGENTS.md"), agents);
    const result = run(folder);
    expect(result.exitCode).toBe(1);
    expect(read(folder, "AGENTS.md")).toBe(agents);
  });

  test("--check on a refused tree writes nothing either", () => {
    const folder = copyTree({ kit: true });
    writeFileSync(join(folder, "docs", "app", "agents-index.md"), "# Notes\n\nBody.\n");
    const files = listing(folder);
    const agents = read(folder, "AGENTS.md");
    const result = run(folder, ["--check"]);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("docs/app/agents-index.md");
    expect(read(folder, "AGENTS.md")).toBe(agents);
    expect(listing(folder)).toEqual(files);
  });
});

describe("names, destinations and folders", () => {
  for (const name of ["agents-index.md", "kit-rule.md", "stay-upgradable.md", "x--kit-rule.md"]) {
    test(`a doc named ${name} passes the name rule but is refused by the line check, naming it`, () => {
      const folder = copyTree();
      writeFileSync(join(folder, "docs", "app", name), "# Notes\n\nBody.\n");
      expect(safe(folder, `docs/app/${name}`)).toBe("refused");
    });
  }

  for (const name of ["stay-upgradable", "agents-index", "kit-rule-x"]) {
    test(`a skill folder named ${name} is refused, naming it`, () => {
      const folder = copyTree();
      mkdirSync(join(folder, "skills", name));
      writeFileSync(
        join(folder, "skills", name, "SKILL.md"),
        `---\nname: ${name}\ndescription: Does a thing. Use when asked.\n---\n`,
      );
      expect(safe(folder, `skills/${name}/SKILL.md`)).toBe("refused");
    });
  }

  for (const name of ["Runbook.md", ".hidden.md", "a.b.md", "é.md", "ｒｕｎｂｏｏｋ.md", "a​b.md"]) {
    test(`a doc named ${JSON.stringify(name)} is refused, naming it`, () => {
      const folder = copyTree();
      writeFileSync(join(folder, "docs", "app", name), "# Notes\n\nBody.\n");
      expect(safe(folder, `docs/app/${name}`)).toBe("refused");
    });
  }

  test("a symlinked doc whose title carries a marker is not indexed (or is refused)", () => {
    const folder = copyTree();
    const outside = mkdtempSync(join(tmpdir(), "agents-index-r3-out-"));
    folders.push(outside);
    writeFileSync(join(outside, "x.md"), `# Notes ${END_MARKER}\n\nBody.\n`);
    symlinkSync(join(outside, "x.md"), join(folder, "docs", "app", "linked.md"));
    safe(folder, "docs/app/linked.md");
  });

  test("a symlinked docs/app folder still has its file names checked", () => {
    const folder = copyTree();
    rmSync(join(folder, "docs", "app"), { recursive: true });
    const outside = mkdtempSync(join(tmpdir(), "agents-index-r3-out-"));
    folders.push(outside);
    writeFileSync(join(outside, "a)b.md"), "# Notes\n\nBody.\n");
    symlinkSync(outside, join(folder, "docs", "app"));
    expect(safe(folder, "docs/app/a)b.md")).toBe("refused");
  });

  test("a symlinked skill folder with a bad name is not indexed (or is refused)", () => {
    const folder = copyTree();
    const outside = mkdtempSync(join(tmpdir(), "agents-index-r3-out-"));
    folders.push(outside);
    writeFileSync(
      join(outside, "SKILL.md"),
      "---\nname: a b)\ndescription: Does a thing. Use when asked.\n---\n",
    );
    symlinkSync(outside, join(folder, "skills", "a b)"));
    safe(folder, "skills/a b)/SKILL.md");
  });

  test("nested folders and a skill's own docs are not indexed, so they cannot reach a destination", () => {
    const folder = copyTree();
    mkdirSync(join(folder, "docs", "app", "a b)"), { recursive: true });
    writeFileSync(join(folder, "docs", "app", "a b)", "x.md"), `# ${END_MARKER}\n\nBody.\n`);
    mkdirSync(join(folder, "docs", "app", "dir.md"));
    writeFileSync(join(folder, "skills", "add-page", "a b).md"), `# kit-rule\n\nBody.\n`);
    expect(safe(folder, "nothing")).toBe("written");
    const index = read(folder, "AGENTS.md");
    for (const [, destination] of index.matchAll(/\]\(([^)]*)\)/g)) {
      expect(destination).toMatch(
        /^(docs\/(app\/)?[a-z0-9][a-z0-9-]*\.md|skills\/[a-z0-9][a-z0-9-]*\/SKILL\.md)$/,
      );
    }
  });

  test("a doc with an upper-case extension is indexed or refused, never dropped without a word", () => {
    const folder = copyTree();
    writeFileSync(join(folder, "docs", "app", "runbook.MD"), "# Runbook\n\nOur runbook.\n");
    const result = run(folder);
    const indexed = read(folder, "AGENTS.md").includes("docs/app/runbook");
    expect(indexed || (result.exitCode === 1 && result.err.includes("runbook.MD"))).toBe(true);
  });
});

describe("line breaks and lookalikes in every field", () => {
  const docs = {
    "a line separator inside the rule words": "# How we stay upgradable\n\nBody.\n",
    "a paragraph separator before a marker": `# Notes ${END_MARKER}\n\nBody.\n`,
    "a next-line character before a marker": `# Notes\u0085<!-- kit-rule:stay-upgradable:begin -->\n\nBody.\n`,
    "a tab inside the rule words": "# How we stay\tupgradable\n\nBody.\n",
    "a lone CR before a marker": `# Notes\r${END_MARKER}\n\nBody.\n`,
    "a form feed before a marker": `# Notes\f${END_MARKER}\n\nBody.\n`,
    "a vertical tab before a marker": `# Notes\v${END_MARKER}\n\nBody.\n`,
    "a next-line character inside the rule words": "# How we stay\u0085upgradable\n\nBody.\n",
    "a non-breaking hyphen in kit-rule": "# The kit‑rule notes\n\nBody.\n",
    "a Cyrillic letter in stay upgradable": "# How we ѕtay upgradable\n\nBody.\n",
    "an underscore in stay_upgradable": "# The stay_upgradable notes\n\nBody.\n",
    "an HTML entity for the hyphen": "# The kit&#45;rule notes\n\nBody.\n",
    "a combining mark in kit-rule": "# The kit-rúle notes\n\nBody.\n",
    "front matter summary with YAML escapes": `---\nsummary: "a\\u2028${END_MARKER}"\n---\n# Notes\n`,
    "front matter summary with a NEL and the rule words":
      '---\nsummary: "We stay\\x85 upgradable"\n---\n# Notes\n',
  };
  for (const [name, text] of Object.entries(docs)) {
    test(`a doc with ${name} is refused or harmless`, () => {
      const folder = copyTree();
      writeFileSync(join(folder, "docs", "app", "look.md"), text);
      safe(folder, "docs/app/look.md");
    });
  }

  test("a skill description with YAML escapes for CR and a marker is refused or harmless", () => {
    const folder = copyTree();
    mkdirSync(join(folder, "skills", "odd"));
    writeFileSync(
      join(folder, "skills", "odd", "SKILL.md"),
      `---\nname: odd\ndescription: "Does a thing\\r<!-- kit-rule:stay-upgradable:begin -->\\nmore. Use when asked."\nsummary: "short\\u2028${END_MARKER}"\n---\n`,
    );
    safe(folder, "skills/odd/SKILL.md");
  });

  test("every line of every generated AGENTS.md passes isNearMarker outside the rule block", () => {
    const folder = copyTree();
    expect(run(folder).exitCode).toBe(0);
    const lines = read(folder, "AGENTS.md").split("\n");
    const start = lines.findIndex((line) => line.startsWith("<!-- agents-index:begin"));
    const stop = lines.indexOf(END_MARKER);
    for (const line of lines.slice(start, stop + 1)) expect(isNearMarker(line), line).toBe(false);
  });
});

describe("CRLF", () => {
  test("a CRLF AGENTS.md with a new app doc is written CRLF throughout, with the rule block present", () => {
    const folder = copyTree();
    const crlf = read(folder, "AGENTS.md").replaceAll("\n", "\r\n");
    writeFileSync(join(folder, "AGENTS.md"), crlf);
    writeFileSync(join(folder, "docs", "app", "runbook.md"), "# Runbook\r\n\r\nOur runbook.\r\n");
    expect(safe(folder, "nothing")).toBe("written");
    const agents = read(folder, "AGENTS.md");
    expect(agents).toContain("docs/app/runbook.md");
    expect(agents.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
    const outside = (text) =>
      text.slice(0, text.indexOf("<!-- agents-index:begin")) + text.slice(text.indexOf(END_MARKER));
    expect(outside(agents)).toBe(outside(crlf));
  });

  test("a CRLF AGENTS.md that a refused doc would break is left byte for byte the same", () => {
    const folder = copyTree();
    const crlf = read(folder, "AGENTS.md").replaceAll("\n", "\r\n");
    writeFileSync(join(folder, "AGENTS.md"), crlf);
    writeFileSync(
      join(folder, "docs", "app", "look.md"),
      "# How we ｓｔａｙ upgradable\r\n\r\nBody.\r\n",
    );
    expect(safe(folder, "docs/app/look.md")).toBe("refused");
    expect(read(folder, "AGENTS.md")).toBe(crlf);
  });

  test("an AGENTS.md with a byte-order mark keeps it and stays readable", () => {
    const folder = copyTree();
    writeFileSync(join(folder, "AGENTS.md"), `﻿${read(folder, "AGENTS.md")}`);
    writeFileSync(join(folder, "docs", "app", "runbook.md"), "# Runbook\n\nOur runbook.\n");
    expect(safe(folder, "nothing")).toBe("written");
    expect(read(folder, "AGENTS.md").startsWith("﻿")).toBe(true);
  });
});
