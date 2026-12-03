// Removes the stay-upgradable rule from an app, at the person's request. It is the person's choice and
// it is not detaching: the app keeps kit-app.json and keeps taking kit releases. The command writes a
// dated record that names the person, notes it in kit-app.json (`ruleRemoved`), and deletes the rule
// block from AGENTS.md. Without that record, a missing block fails `vp run kit:upstream-check`.
//   vp run kit:remove-rule -- --approved-by "<name>" --reason "<one line>"
//
// It refuses when CI is set or when it is not run from a terminal. That is a speed bump, not a lock: a
// program can supply a terminal. The control is the named record, which every run of
// `vp run kit:upstream-check` reads and prints (who, when, where), and the pull request that carries it.
// Exit 0: done. Exit 1: refused because of the repository's state. Exit 2: refused because of the
// command line or the way it was run. Design: docs/design/stay-upgradable.md, "Amendment".
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkFreeText,
  normaliseText,
  parseKitApp,
  parseRuleBlock,
} from "@secretcity/baseline-check/upgradability";
import { kitAppText } from "./kit-app.mjs";
import { modeOf, readSnapshot } from "./kit-files.mjs";

const REFUSED = "kit:remove-rule: refused.";
const MARKDOWN_SPECIALS = /[\\`*_[\]<>|~&]/g;
const escapeMarkdown = (value) => value.replace(MARKDOWN_SPECIALS, "\\$&");

/** Parses the command line: `{ approvedBy, reason }` or `{ error }` (exit 2). */
export function parseRemoveRuleArgs(argv) {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const found = {};
  for (let at = 0; at < args.length; at += 1) {
    const name = args[at];
    if (name !== "--approved-by" && name !== "--reason") {
      return { error: `${REFUSED} Unknown argument ${name}. Options: --approved-by, --reason.` };
    }
    if (name in found) return { error: `${REFUSED} ${name} is given twice.` };
    if (args[at + 1] === undefined) return { error: `${REFUSED} ${name} needs a value.` };
    found[name] = args[at + 1];
    at += 1;
  }
  if (found["--approved-by"] === undefined) {
    return {
      error: `${REFUSED} Removing the rule needs the person's approval, given as --approved-by "<their name>". Ask the person first; never remove the rule to make a check pass.`,
    };
  }
  const approvedBy = found["--approved-by"].normalize("NFC").replace(/^ +| +$/g, "");
  if (found["--reason"] === undefined) {
    return {
      error: `${REFUSED} The record needs the person's reason, given as --reason "<one line>".`,
    };
  }
  const reason = found["--reason"].normalize("NFC").replace(/^ +| +$/g, "");
  const problems = [
    ...checkFreeText(approvedBy, "approved-by"),
    ...checkFreeText(reason, "reason"),
  ];
  if (problems.length > 0) return { error: `${REFUSED} ${problems[0]}` };
  return { approvedBy, reason };
}

export function removalRecordText({ date, approvedBy, reason, kit }) {
  return `---
type: decision
description: "The person removed the stay-upgradable rule from this app's AGENTS.md; the app keeps taking kit releases."
status: accepted
date: ${date}
deciders: [${JSON.stringify(approvedBy)}]
supersedes: []
tags: [decision, remove-upgrade-rule]
kit: { repository: ${JSON.stringify(kit.repository)}, tag: ${JSON.stringify(kit.tag)} }
---

# Remove the stay-upgradable rule

## Context

${escapeMarkdown(reason)}

Approved by ${escapeMarkdown(approvedBy)} on ${date}.

Until today this app's \`AGENTS.md\` carried the stay-upgradable rule: change only the files the app owns, so that every kit release can be taken.

## Decision

The rule block is removed from \`AGENTS.md\`. This is the person's choice and it is not detaching: the app keeps taking kit releases from ${kit.repository}, and \`kit-app.json\` still says \`"upstream": "tracked"\`.

- \`kit-app.json\` names this record in \`ruleRemoved\`.
- \`vp run kit:upstream-check\` still reports every kit file that differs from ${kit.tag}, as warnings that do not fail while this record exists.

## Putting the rule back

Put the rule block back in \`AGENTS.md\` exactly as the kit ships it, remove \`ruleRemoved\` from \`kit-app.json\`, and record that in a new decision that supersedes this one.
`;
}

function nextNumber(folder) {
  let highest = 0;
  if (existsSync(folder)) {
    for (const name of readdirSync(folder)) {
      const match = /^(\d{4})-/.exec(name);
      if (match) highest = Math.max(highest, Number(match[1]));
    }
  }
  return highest + 1;
}

function localDate(now) {
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The AGENTS.md text with the rule block (and one blank line after it) removed. */
export function withoutRuleBlockLines(text) {
  const lines = normaliseText(text).split("\n");
  const block = parseRuleBlock(text);
  if (block.state !== "present") return text;
  const after = lines[block.endLine] === "" ? block.endLine + 1 : block.endLine;
  return [...lines.slice(0, block.beginLine - 1), ...lines.slice(after)].join("\n");
}

/**
 * Runs the command. `interactive` is true when a person is at a terminal and CI is not set; `now`
 * is injectable for tests. Returns the exit code.
 */
export function runRemoveRule({
  root,
  argv,
  interactive,
  now = new Date(),
  write = console.log,
  warn = console.error,
}) {
  const parsed = parseRemoveRuleArgs(argv);
  if (parsed.error) {
    warn(parsed.error);
    return 2;
  }
  if (!interactive) {
    warn(
      `${REFUSED} The person runs this command themselves, at a terminal and outside CI. It refuses when CI is set or when it is not attached to a terminal; that is a speed bump, and the record that names the person is the control. Tell the person what you need and why.`,
    );
    return 2;
  }
  const refuse = (reason) => {
    warn(`${REFUSED} ${reason}`);
    return 1;
  };
  const mode = modeOf(root);
  if (mode !== "app") {
    return refuse(
      mode === "kit"
        ? "kit:remove-rule is for an app made from the kit; this is the kit itself."
        : mode === "overlay"
          ? "kit:remove-rule is for an app made from the kit; this is an overlay."
          : "kit-app.json is missing or both manifests are here.",
    );
  }
  const snapshot = readSnapshot(root);
  const manifest = parseKitApp(readFileSync(join(root, "kit-app.json"), "utf8"), {
    kitFiles: snapshot.ok ? Object.keys(snapshot.snapshot.files) : [],
  });
  if (!manifest.ok) return refuse(`kit-app.json is invalid: ${manifest.problems.join("; ")}.`);
  const app = manifest.value;
  if (app.upstream !== "tracked")
    return refuse(
      `This app is already standalone (${app.detached?.record}); there is no rule to remove.`,
    );
  const agentsPath = join(root, "AGENTS.md");
  const agents = existsSync(agentsPath) ? readFileSync(agentsPath, "utf8") : undefined;
  const block = parseRuleBlock(agents);
  if (block.state === "removed") return refuse("The rule block is already removed.");
  if (block.state !== "present") {
    return refuse(
      `The rule block in AGENTS.md is malformed${block.state === "malformed" ? `: ${block.problems.map((item) => item.problem).join("; ")}` : ""}. Put it back as the kit ships it first.`,
    );
  }
  try {
    const status = execFileSync("git", ["status", "--porcelain", "-z"], {
      cwd: root,
      encoding: "utf8",
    });
    if (status !== "")
      return refuse("Commit or stash your changes first, so the removal is a commit of its own.");
  } catch {
    return refuse("This folder is not a Git repository.");
  }
  const folder = join(root, "docs/app/decisions");
  for (const part of ["docs", "docs/app", "docs/app/decisions"]) {
    const stat = existsSync(join(root, part)) ? lstatSync(join(root, part)) : undefined;
    if (stat?.isSymbolicLink()) return refuse(`${part} is a symbolic link.`);
  }
  const number = nextNumber(folder);
  if (number > 9999) return refuse("There is no free record number.");
  const record = `docs/app/decisions/${String(number).padStart(4, "0")}-remove-upgrade-rule.md`;
  const date = localDate(now);

  const nextManifest = { ...app, ruleRemoved: { on: date, record } };
  const writes = [
    [
      record,
      removalRecordText({
        date,
        approvedBy: parsed.approvedBy,
        reason: parsed.reason,
        kit: app.kit,
      }),
    ],
    ["kit-app.json", kitAppText(nextManifest)],
    ["AGENTS.md", withoutRuleBlockLines(agents)],
  ];
  mkdirSync(folder, { recursive: true });
  for (const [path, text] of writes) {
    const target = join(root, path);
    if (path === record) {
      // Exclusive create: an existing record is never overwritten.
      writeFileSync(target, text, { flag: "wx" });
    } else {
      mkdirSync(dirname(target), { recursive: true });
      const temporary = `${target}.tmp-${process.pid}`;
      writeFileSync(temporary, text);
      renameSync(temporary, target);
    }
  }
  write(`kit:remove-rule: the stay-upgradable rule is removed. The app keeps taking kit releases.
Wrote ${record}
Changed kit-app.json (ruleRemoved)
Changed AGENTS.md (the rule block is gone)
Review these three files with the person and commit them together, as one commit of their own.`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(
    runRemoveRule({
      root: fileURLToPath(new URL("../../", import.meta.url)),
      argv: process.argv.slice(2),
      interactive: Boolean(process.stdin.isTTY) && !process.env.CI,
    }),
  );
}
