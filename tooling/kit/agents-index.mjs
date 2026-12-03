// The index of the kit's docs and skills, written into AGENTS.md between two markers, and the kit's
// own llms.txt. An agent reads AGENTS.md first, so it should find every doc and skill from there.
//   vp run agents:generate             write the index (and llms.txt, in the kit itself)
//   vp run agents:check                fail when a file is stale, or AGENTS.md is over its size limit
//
// Everything outside the markers in AGENTS.md is written by hand and never touched; the
// stay-upgradable rule block in particular stays exactly where it is. An app copied from the kit
// runs the same script and gets an index of its own docs and skills. llms.txt is the kit's own
// (it is read outside the repository, by full URL) and is not copied into apps.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isNearMarker, parseRuleBlock } from "@secretcity/baseline-check/upgradability";
import { parse as parseYaml } from "yaml";

export const AGENTS_PATH = "AGENTS.md";
export const LLMS_PATH = "llms.txt";
export const MAX_AGENTS_BYTES = 8192;
/** The longest summary AGENTS.md shows. Longer first sentences are cut at a natural break. */
export const MAX_SUMMARY_CHARACTERS = 40;
export const BEGIN_MARKER =
  "<!-- agents-index:begin (written by `vp run agents:generate`; do not edit by hand) -->";
export const END_MARKER = "<!-- agents-index:end -->";

const REGENERATE = "vp run agents:generate";
const CUT_WORDS = /,| - | (?:using|by|with|through|from|that|which|and|to|so) /g;
const MIN_CUT = 20;
const DOC_FILE_NAME = /^[a-z0-9][a-z0-9-]*\.md$/;
const SKILL_NAME = /^[a-z0-9][a-z0-9-]*$/;
const SUMMARY_COMMENT = /^<!--\s*summary:\s*(.*?)\s*-->$/;

/** Thrown for a problem the person can fix; the message says how. */
export class IndexError extends Error {}

const normalise = (text) => text.replaceAll("\r\n", "\n").replaceAll("\r", "\n");

/** Splits optional `---` front matter from the body. */
function splitFrontMatter(text, path) {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (!match) return { data: {}, body: text };
  let data;
  try {
    data = parseYaml(match[1]) ?? {};
  } catch {
    throw new IndexError(`${path}: the front matter between the --- lines is not valid YAML.`);
  }
  return { data: typeof data === "object" && !Array.isArray(data) ? data : {}, body: match[2] };
}

/** Markdown reduced to the words a person reads: links become their text; emphasis and images go. */
function plain(text) {
  return text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*?|__/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The first sentence of a text: up to the first full stop followed by a space or the end. */
function firstSentence(text) {
  const clean = plain(text).replace(/ ?\([^)]*\)/g, "");
  const stop = /[.!?](?:\s|$)/.exec(clean);
  return (stop ? clean.slice(0, stop.index) : clean).trim();
}

/**
 * Shortens a sentence to `limit` characters: at the last natural break (a comma, or a word such as
 * "using" or "with") that keeps at least a few words, else at a word with an ellipsis. Inline code
 * is never left open.
 */
export function clip(sentence, limit = MAX_SUMMARY_CHARACTERS) {
  if (sentence.length <= limit) return sentence;
  let cut = -1;
  for (const found of sentence.matchAll(CUT_WORDS)) {
    if (found.index > limit) break;
    if (found.index >= limit * 0.7) cut = found.index;
  }
  let text;
  if (cut !== -1) text = sentence.slice(0, cut);
  else {
    text = sentence.slice(0, limit - 1);
    text = `${text.slice(0, Math.max(text.lastIndexOf(" "), MIN_CUT))}…`;
  }
  if ((text.match(/`/g) ?? []).length % 2 === 1) {
    text = `${text.slice(0, text.lastIndexOf("`")).trimEnd()}…`;
  }
  return text.replace(/[\s,;:-]+$/, "");
}

/**
 * Refuses text that would break AGENTS.md or its stay-upgradable rule block when written into the
 * index: HTML comment syntax, the index markers, and the words the rule block is found by.
 */
function checkIndexText(path, what, text) {
  if (/<!--|-->|agents-index/i.test(text)) {
    throw new IndexError(
      `${path}: the ${what} "${text}" contains comment syntax or "agents-index", which would break the index markers in AGENTS.md. Reword it.`,
    );
  }
  if (/stay[\s-]*upgradable|kit-rule/i.test(text)) {
    throw new IndexError(
      `${path}: the ${what} "${text}" contains "stay upgradable" or "kit-rule". The upgrade checks find the rule block in AGENTS.md by those words, so an index entry that holds them makes the rule block read as malformed. Reword it.`,
    );
  }
  return text;
}

/** The first `# Title` line outside a code fence, as its line number, or -1. */
function titleLine(lines) {
  let fenced = false;
  for (const [at, line] of lines.entries()) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced && /^# \S/.test(line)) return at;
  }
  return -1;
}

/**
 * The title and the summary of a doc, or throws. The summary is, in order: a `<!-- summary: ... -->`
 * comment directly under the title (it does not show on GitHub); `summary:` in front matter; the
 * first sentence of the first plain paragraph. Titles have `[` and `]` escaped, so a title cannot
 * become a link.
 */
export function readDoc(path, text) {
  const { data, body } = splitFrontMatter(normalise(text), path);
  const lines = body.split("\n");
  const titleAt = titleLine(lines);
  if (titleAt === -1) {
    throw new IndexError(`${path}: it has no title. Start the page with a "# Title" line.`);
  }
  const title = checkIndexText(
    path,
    "title",
    plain(lines[titleAt].slice(2))
      .replace(/\s*\(\d[^)]*\)$/, "")
      .trim(),
  ).replace(/[\\[\]]/g, (character) => `\\${character}`);
  const rest = lines.slice(titleAt + 1);
  const first = rest.findIndex((line) => line.trim() !== "");
  const comment = first === -1 ? undefined : SUMMARY_COMMENT.exec(rest[first].trim())?.[1];
  let summary = comment === undefined ? "" : plain(comment);
  if (summary === "" && typeof data.summary === "string") summary = plain(data.summary);
  if (summary === "") {
    const paragraph = [];
    const start = rest.findIndex((line) => line.trim() !== "" && !/^<!--.*-->$/.test(line.trim()));
    for (const line of start === -1 ? [] : rest.slice(start)) {
      if (line.trim() === "") break;
      paragraph.push(line);
    }
    if (paragraph.length > 0 && !/^(#|\||[-*>]\s|\d+\.\s|```|~~~|<)/.test(paragraph[0])) {
      summary = firstSentence(paragraph.join(" "));
    }
  }
  if (summary === "") {
    throw new IndexError(
      `${path}: it has no summary. Put a plain paragraph directly under the title (its first sentence is the summary), or add a "<!-- summary: ... -->" line directly under the title.`,
    );
  }
  return { title, summary: checkIndexText(path, "summary", summary) };
}

/**
 * The name and summary of a skill, or throws. The summary is the optional short `summary:` in the
 * front matter, else the first sentence of the description (which `sentence` always holds).
 */
export function readSkill(path, text) {
  const { data } = splitFrontMatter(normalise(text), path);
  if (typeof data.name !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(data.name.trim())) {
    throw new IndexError(
      `${path}: the front matter needs a "name" of lowercase letters, digits and hyphens.`,
    );
  }
  if (typeof data.description !== "string" || firstSentence(data.description) === "") {
    throw new IndexError(`${path}: the front matter has no "description".`);
  }
  const sentence = checkIndexText(path, "description", firstSentence(data.description));
  const short = typeof data.summary === "string" ? plain(data.summary) : "";
  return {
    name: data.name.trim(),
    summary: short === "" ? sentence : checkIndexText(path, "summary", short),
    sentence,
  };
}

/** Every `docs/*.md`, `docs/app/*.md` and skill of the tree at `root`, sorted by name: `{ docs, skills }`. */
export function collectEntries(root) {
  const docs = [];
  // The kit's docs, and an app's own (`docs/app/`, the one place an app owns).
  for (const directory of ["docs", "docs/app"]) {
    const docsDirectory = join(root, directory);
    if (!existsSync(docsDirectory)) continue;
    for (const entry of readdirSync(docsDirectory, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(md|markdown)$/i.test(entry.name)) continue;
      const path = `${directory}/${entry.name}`;
      if (!DOC_FILE_NAME.test(entry.name)) {
        throw new IndexError(
          `${path}: a doc's file name is lowercase letters, digits and hyphens, then .md (for example docs/app/runbook.md). Rename the file.`,
        );
      }
      docs.push({ path, ...readDoc(path, readFileSync(join(root, path), "utf8")) });
    }
  }
  const skills = [];
  const skillsDirectory = join(root, "skills");
  if (existsSync(skillsDirectory)) {
    for (const entry of readdirSync(skillsDirectory, { withFileTypes: true })) {
      const path = `skills/${entry.name}/SKILL.md`;
      if (!entry.isDirectory() || !existsSync(join(root, path))) continue;
      if (!SKILL_NAME.test(entry.name)) {
        throw new IndexError(
          `${path}: a skill's folder name is lowercase letters, digits and hyphens. Rename the folder.`,
        );
      }
      const skill = readSkill(path, readFileSync(join(root, path), "utf8"));
      if (skill.name !== entry.name) {
        throw new IndexError(
          `${path}: the name "${skill.name}" must equal the folder name "${entry.name}".`,
        );
      }
      skills.push({ path, ...skill });
    }
  }
  const byPath = (a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  return { docs: docs.sort(byPath), skills: skills.sort(byPath) };
}

/** The lines of one index entry, as AGENTS.md shows it. */
const skillLine = (skill) => `- [\`${skill.name}\`](${skill.path}): ${clip(skill.summary)}`;
const docLine = (doc) => `- [${doc.title}](${doc.path}): ${clip(doc.summary)}`;

/**
 * Refuses an index line that the upgrade checks would read as a rule-block marker or that holds
 * comment syntax, after the same normalising they do. This is the check on the output: it holds
 * whatever field (path, name, title, summary) the text came from.
 */
export function checkRenderedLine(path, line) {
  const flat = line
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .toLowerCase();
  if (flat.includes("<!--") || flat.includes("-->") || flat.includes("agents-index")) {
    throw new IndexError(
      `${path}: its index line holds comment syntax or "agents-index", which would break the markers in AGENTS.md. Reword its title or summary, or rename the file.`,
    );
  }
  if (isNearMarker(line)) {
    throw new IndexError(
      `${path}: its index line holds "stay upgradable", "kit-rule" or a lookalike (the upgrade checks find the rule block in AGENTS.md by those words, so the rule block would read as malformed). Reword its title or summary, or rename the file.`,
    );
  }
}

/** The generated section of AGENTS.md, markers included, without a trailing newline. */
export function renderIndexBlock({ docs, skills }) {
  return [
    BEGIN_MARKER,
    "",
    "## Skills",
    "",
    "Load the matching skill first; each has a done-check.",
    "",
    ...skills.map(skillLine),
    "",
    "## Docs",
    "",
    ...docs.map(docLine),
    "",
    END_MARKER,
  ].join("\n");
}

/**
 * AGENTS.md with its generated section replaced by `block`, or throws when the markers are missing.
 * Everything outside the markers keeps its bytes, and the section takes the file's own line ending.
 */
export function replaceIndexBlock(agents, block) {
  const start = agents.indexOf("<!-- agents-index:begin");
  const stop = agents.indexOf(END_MARKER);
  if (
    start === -1 ||
    stop === -1 ||
    stop < start ||
    agents.indexOf("<!-- agents-index:begin", start + 1) !== -1
  ) {
    throw new IndexError(
      `${AGENTS_PATH}: it needs one ${BEGIN_MARKER} line and one ${END_MARKER} line, in that order, where the index belongs.`,
    );
  }
  const eol = agents.includes("\r\n") ? "\r\n" : "\n";
  return (
    agents.slice(0, start) + block.replaceAll("\n", eol) + agents.slice(stop + END_MARKER.length)
  );
}

/** The text of llms.txt for the kit: a name, a summary and full links (it is read outside the repository). */
export function renderLlms({ docs, skills }, { name, repository, summary }) {
  const base = `https://github.com/${repository}/blob/main/`;
  return `${[
    `# ${name}`,
    "",
    `> ${summary}`,
    "",
    "Start with AGENTS.md: it holds the rules and indexes every doc and skill below.",
    "",
    "## Start here",
    "",
    `- [AGENTS.md](${base}AGENTS.md): the rules for agents working in a repository made from the kit`,
    `- [README](${base}README.md): what the kit is and how to start`,
    "",
    "## Docs",
    "",
    ...docs.map((doc) => `- [${doc.title}](${base}${doc.path}): ${doc.summary}`),
    "",
    "## Skills",
    "",
    ...skills.map((skill) => `- [${skill.name}](${base}${skill.path}): ${skill.sentence}`),
  ].join("\n")}\n`;
}

/** The kit's identity for llms.txt, from service.yaml and the first paragraph of AGENTS.md. */
function readIdentity(root, agents) {
  let service;
  try {
    service = parseYaml(readFileSync(join(root, "service.yaml"), "utf8"));
  } catch {
    throw new IndexError(
      "service.yaml: it cannot be read, and llms.txt needs its brand name and repository.",
    );
  }
  const name = service?.brand?.name;
  const repository = service?.repository;
  if (typeof name !== "string" || typeof repository !== "string") {
    throw new IndexError('service.yaml: llms.txt needs "brand.name" and "repository".');
  }
  const paragraph = normalise(agents)
    .split("\n")
    .slice(1)
    .join("\n")
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .find((part) => part !== "" && !part.startsWith("<!--") && !part.startsWith("#"));
  if (paragraph === undefined) {
    throw new IndexError(
      "AGENTS.md: llms.txt takes its summary from the paragraph under the title, and there is none.",
    );
  }
  return { name, repository, summary: plain(paragraph.replace(/\n/g, " ")) };
}

/**
 * Docs that stay in the kit: copier.yml leaves them out of an app, so AGENTS.md (which is copied
 * into the app) must not list them. llms.txt, which is the kit's own, does. A test holds this list
 * equal to the docs copier.yml excludes.
 */
export const KIT_ONLY_DOCS = ["docs/reference-site.md"];

/** True in the kit and its overlays (`copier.yml` is not copied into an app). */
export const writesLlms = (root) => existsSync(join(root, "copier.yml"));

/** The files this tree should hold: `{ path, text }` for AGENTS.md and, in the kit, llms.txt. Throws IndexError. */
export function expectedFiles(root, { check = false } = {}) {
  const everything = collectEntries(root);
  // AGENTS.md is copied into every app, so it lists only the docs an app has (KIT_ONLY_DOCS).
  const entries = {
    ...everything,
    docs: everything.docs.filter((doc) => !KIT_ONLY_DOCS.includes(doc.path)),
  };
  const current = readFileSync(join(root, AGENTS_PATH), "utf8");
  for (const doc of entries.docs) checkRenderedLine(doc.path, docLine(doc));
  for (const skill of entries.skills) checkRenderedLine(skill.path, skillLine(skill));
  const agents = replaceIndexBlock(current, renderIndexBlock(entries));
  checkWholeFile(current, agents, check);
  const bytes = Buffer.byteLength(agents);
  if (bytes > MAX_AGENTS_BYTES) throw new IndexError(sizeMessage(entries, agents, bytes));
  const files = [{ path: AGENTS_PATH, text: agents }];
  if (writesLlms(root)) {
    files.push({ path: LLMS_PATH, text: renderLlms(everything, readIdentity(root, agents)) });
  }
  return files;
}

/**
 * The backstop: the new AGENTS.md must still have exactly one index block and a rule block the
 * upgrade checks read the way they read the old one. Refuses to write it otherwise.
 */
function checkWholeFile(before, after, check) {
  const count = (text, needle) => text.split(needle).length - 1;
  // Under --check nothing is written, so the messages do not say that nothing was.
  const outcome = check ? "" : ", so it was not written";
  if (count(after, END_MARKER) !== 1 || count(after, "<!-- agents-index:begin") !== 1) {
    throw new IndexError(
      `${AGENTS_PATH}: the generated file would hold more than one index block${outcome}.`,
    );
  }
  const was = parseRuleBlock(before);
  const now = parseRuleBlock(after);
  if (now.state === "malformed") {
    const problems = now.problems.map((item) => item.problem).join("; ");
    if (was.state === "malformed") {
      // The text outside the index already breaks the rule block; the generator did not cause it.
      const lines = was.problems.flatMap((item) => (item.line === undefined ? [] : [item.line]));
      throw new IndexError(
        `${AGENTS_PATH} is already malformed: the stay-upgradable rule block reads as malformed in the current file (${was.problems.map((item) => item.problem).join("; ")}${lines.length > 0 ? `; line numbers are in the current file` : ""}). Fix it by hand; the generator leaves text outside the index alone and will not run until the rule block reads as present.`,
      );
    }
    throw new IndexError(
      `${AGENTS_PATH}: the stay-upgradable rule block would read as malformed in the generated file (${problems})${outcome}.`,
    );
  }
  if (was.state === "present" && (now.state !== "present" || now.text !== was.text)) {
    throw new IndexError(
      `${AGENTS_PATH}: the generated file would change the stay-upgradable rule block${outcome}.`,
    );
  }
}

/** The message for an AGENTS.md over its limit: where the bytes are, and what to trim. */
function sizeMessage(entries, agents, bytes) {
  const block = renderIndexBlock(entries);
  const indexBytes = Buffer.byteLength(block);
  const lines = [...entries.skills.map(skillLine), ...entries.docs.map(docLine)];
  const longest = lines
    .sort((a, b) => Buffer.byteLength(b) - Buffer.byteLength(a))
    .slice(0, 3)
    .map((line) => `  ${line}`)
    .join("\n");
  return [
    `${AGENTS_PATH} would be ${bytes} bytes; the limit is ${MAX_AGENTS_BYTES}, so agents can read it whole.`,
    `The generated index is ${indexBytes} bytes (${entries.skills.length} skills, ${entries.docs.length} docs); the hand-written text around it is ${bytes - indexBytes} bytes.`,
    "To fit: shorten summaries (a `<!-- summary: ... -->` line under a doc's title; a skill's `summary:` front matter line), and move long prose out of AGENTS.md into a doc under docs/app, which the index lists in one line. In the kit itself, also shorten the hand-written text outside the markers. The longest index entries:",
    longest,
  ].join("\n");
}

/** Runs the command; returns the exit code. Output goes through `write` and `warn`. */
export function runAgentsIndex({ root, argv, write = console.log, warn = console.error }) {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const unknown = args.find((arg) => arg !== "--check");
  if (unknown !== undefined) {
    warn(`agents-index: unknown argument ${unknown}. Options: --check.`);
    return 2;
  }
  let files;
  try {
    files = expectedFiles(root, { check: args.includes("--check") });
  } catch (error) {
    if (!(error instanceof IndexError)) throw error;
    warn(`agents-index: ${error.message}`);
    return 1;
  }
  const stale = files.filter(({ path, text }) => {
    const file = join(root, path);
    return !existsSync(file) || readFileSync(file, "utf8") !== text;
  });
  if (args.includes("--check")) {
    if (stale.length > 0) {
      warn(
        `agents-index: ${stale.map(({ path }) => path).join(" and ")} no longer ${stale.length === 1 ? "matches" : "match"} the docs and skills. Run ${REGENERATE} and commit the result.`,
      );
      return 1;
    }
    write(
      `agents-index: ${files.map(({ path }) => path).join(" and ")} ${files.length === 1 ? "matches" : "match"} the docs and skills.`,
    );
    return 0;
  }
  for (const { path, text } of stale) writeFileSync(join(root, path), text);
  write(
    stale.length === 0
      ? "agents-index: nothing to change."
      : `agents-index: wrote ${stale.map(({ path }) => path).join(" and ")}.`,
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(
    runAgentsIndex({
      root: fileURLToPath(new URL("../../", import.meta.url)),
      argv: process.argv.slice(2),
    }),
  );
}
