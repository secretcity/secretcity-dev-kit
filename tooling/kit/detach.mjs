// Detaches an app from the kit, at the person's request: the app becomes its own standalone repository
// and takes no further kit releases. The command writes a dated decision record that names the person
// and the reason, marks `kit-app.json` as standalone, notes `_detached: true` in `.copier-answers.yml`
// and replaces the stay-upgradable rule block in AGENTS.md with a one-line note.
//   vp run kit:detach -- --approved-by "<name>" --reason "<one line>" [--dry-run]
//
// An agent may run it once the person has expressly approved the detach in conversation, so it does not
// refuse an unattended run. It does refuse without both flags, and the record is where a reviewer sees who
// approved and why. It is not `kit:remove-rule`: removing the rule keeps the app on the kit, detaching
// leaves the kit, and neither command does the other's work.
// Exit 0: detached (or, with --dry-run, would detach). Exit 1: refused because of the repository's state.
// Exit 2: refused because of the command line. Every refusal starts `kit:detach: refused.` and writes
// nothing. Design: docs/design/stay-upgradable.md, section 1.11.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkFreeText,
  normaliseText,
  parseKitApp,
  parseRuleBlock,
  RULE_DETACHED,
} from "@secretcity/baseline-check/upgradability";
import { parse as parseYaml } from "yaml";
import { kitAppText } from "./kit-app.mjs";
import { modeOf, readSnapshot } from "./kit-files.mjs";

const REFUSED = "kit:detach: refused.";
const FLAGS = ["--approved-by", "--reason", "--dry-run"];
const MARKDOWN_SPECIALS = /[\\`*_[\]<>|~&]/g;
const escapeMarkdown = (value) => value.replace(MARKDOWN_SPECIALS, "\\$&");
// A line that starts with one of these would turn the paragraph into a heading, a list or a rule.
const escapeLineStart = (value) => value.replace(/^(#|-|\+|=|\d+[.)])/, "\\$1");

/** Parses the command line: `{ approvedBy, reason, dryRun }` or `{ error }` (exit 2). */
export function parseDetachArgs(argv) {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const found = {};
  let dryRun = false;
  for (let at = 0; at < args.length; at += 1) {
    const name = args[at];
    if (name === "--dry-run") {
      dryRun = true;
      continue;
    }
    if (name !== "--approved-by" && name !== "--reason") {
      return {
        error: `${REFUSED} Unknown argument ${name}. Options: --approved-by, --reason, --dry-run.`,
      };
    }
    if (name in found) return { error: `${REFUSED} ${name} is given twice.` };
    if (args[at + 1] === undefined || FLAGS.includes(args[at + 1])) {
      return { error: `${REFUSED} ${name} needs a value.` };
    }
    found[name] = args[at + 1];
    at += 1;
  }
  if (found["--approved-by"] === undefined || found["--reason"] === undefined) {
    return {
      error: `${REFUSED} Detaching needs the person's approval, given as both --approved-by "<their name>" and --reason "<one line>". Ask the person first; never detach to make a check pass.`,
    };
  }
  const approvedBy = found["--approved-by"].normalize("NFC").replace(/^ +| +$/g, "");
  const reason = found["--reason"].normalize("NFC").replace(/^ +| +$/g, "");
  const problems = [
    ...checkFreeText(approvedBy, "approved-by"),
    ...checkFreeText(reason, "reason"),
  ];
  if (problems.length > 0) return { error: `${REFUSED} ${problems[0]}` };
  return { approvedBy, reason, dryRun };
}

/** The decision record, as design section 1.11 gives it. `commit` is `_commit` from the answers, or empty. */
export function detachRecordText({
  date,
  approvedBy,
  reason,
  kit,
  commit = "",
  hadAnswers = true,
}) {
  const copierLine = hadAnswers
    ? "`.copier-answers.yml` keeps its history and adds `_detached: true`."
    : "There was no `.copier-answers.yml`, so nothing was added there.";
  return `---
type: decision
description: "This app leaves the secretcity dev kit and becomes its own standalone repository."
status: accepted
date: ${date}
deciders: [${JSON.stringify(approvedBy)}]
supersedes: []
tags: [decision, detach-from-kit]
kit: { repository: ${JSON.stringify(kit.repository)}, tag: ${JSON.stringify(kit.tag)}, commit: ${JSON.stringify(commit)} }
---

# Detach from the secretcity dev kit

## Context

${escapeLineStart(escapeMarkdown(reason))}

Approved by ${escapeMarkdown(approvedBy)} on ${date}.

Until today this app took releases of the secretcity dev kit (${kit.repository}). The last kit release it took is ${kit.tag}. Its \`AGENTS.md\` carried the stay-upgradable rule: change only the files the app owns, so that every kit release can be taken.

## Decision

This app is now its own standalone repository, with no further direct update support from the kit.

- \`kit-app.json\` says \`"upstream": "standalone"\` and points at this record.
- ${copierLine}
- \`AGENTS.md\` carries a one-line note in place of the rule block.

## What stops working

- \`copier update\`: the kit no longer supports taking a release into this app. Its update guard stops \`copier update --trust\` before anything is written, and Copier refuses to update without \`--trust\`. Anyone who gets round that resolves every conflict by hand.
- The \`align-app\` skill and its steps for taking a kit release: they stop when \`.copier-answers.yml\` has \`_detached: true\`.
- Kit migrations: the steps later kit releases run during \`copier update\` are not run for this app.
- \`vp run kit:upstream-check\` passes with nothing to check. Kit files may now be changed freely.
- Kit fixes, security fixes included, reach this app only when someone copies them in by hand.

## Reversing this

Detaching is reversible only by hand. To take kit releases again:

1. Set \`"upstream": "tracked"\` in \`kit-app.json\` and remove \`detached\`.
2. Remove \`_detached: true\` from \`.copier-answers.yml\`.
3. Put the rule block back in \`AGENTS.md\` exactly as the kit ships it at \`kit.tag\`.
4. Make every kit file match the kit again, until \`vp run kit:upstream-check\` passes.
5. Record that in a new decision, which supersedes this one.
`;
}

/** The one line that replaces the rule block. Nothing the person typed goes into it. */
export function detachedNote({ date, record }) {
  return `${RULE_DETACHED} This app left the secretcity dev kit on ${date} and is now its own standalone repository: it takes no further kit releases. The decision is in ${record}.`;
}

/**
 * AGENTS.md with the rule block (begin marker line through end marker line) replaced by the note.
 * When the block was already removed, the note goes under the first `# ` title instead.
 */
export function withDetachedNote(text, note) {
  const lines = normaliseText(text).split("\n");
  const block = parseRuleBlock(text);
  if (block.state === "present") {
    return [...lines.slice(0, block.beginLine - 1), note, ...lines.slice(block.endLine)].join("\n");
  }
  const title = lines.findIndex((line) => line.startsWith("# "));
  const rest = lines.slice(title + 1);
  while (rest[0] === "") rest.shift();
  return [...lines.slice(0, title + 1), "", note, "", ...rest].join("\n");
}

/** One more than the highest four-digit prefix of any entry in `folder` (1 when there is none). */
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

/**
 * Runs the command and returns the exit code. `now` and `fileSystem` (the calls that write) are
 * injectable for tests.
 */
export function runDetach({
  root,
  argv,
  now = new Date(),
  write = console.log,
  warn = console.error,
  fileSystem: injected = {},
}) {
  const fileSystem = { mkdirSync, writeFileSync, renameSync, rmSync, ...injected };
  const parsed = parseDetachArgs(argv);
  if (parsed.error) {
    warn(parsed.error);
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
        ? "kit:detach is for an app made from the kit; this is the kit itself."
        : mode === "overlay"
          ? "kit:detach is for an app made from the kit; this is an overlay."
          : "kit-app.json is missing or both manifests are here.",
    );
  }
  const snapshot = readSnapshot(root);
  const manifest = parseKitApp(readFileSync(join(root, "kit-app.json"), "utf8"), {
    kitFiles: snapshot.ok ? Object.keys(snapshot.snapshot.files) : [],
  });
  if (!manifest.ok) return refuse(`kit-app.json is invalid: ${manifest.problems.join("; ")}.`);
  const app = manifest.value;
  if (app.upstream !== "tracked") {
    return refuse(`This app is already standalone (${app.detached?.record}).`);
  }
  const agentsPath = join(root, "AGENTS.md");
  const agents = existsSync(agentsPath) ? readFileSync(agentsPath, "utf8") : undefined;
  const block = parseRuleBlock(agents);
  if (block.state !== "present" && block.state !== "removed") {
    return refuse(
      `The rule block in AGENTS.md is malformed${block.state === "malformed" ? `: ${block.problems.map((item) => item.problem).join("; ")}` : ""}. Put it back as the kit ships it before detaching.`,
    );
  }
  try {
    const prefix = execFileSync("git", ["rev-parse", "--show-prefix"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (prefix !== "") throw new Error("inside another repository");
    const status = execFileSync("git", ["status", "--porcelain", "-z"], {
      cwd: root,
      encoding: "utf8",
    });
    if (status !== "") {
      return refuse("Commit or stash your changes first, so the detach is a commit of its own.");
    }
  } catch {
    return refuse("This folder is not a Git repository.");
  }
  const folder = join(root, "decisions");
  if (existsSync(folder) && lstatSync(folder).isSymbolicLink()) {
    return refuse("decisions is a symbolic link.");
  }
  if (existsSync(folder) && !lstatSync(folder).isDirectory()) {
    return refuse("decisions exists but is not a folder. Move it away before detaching.");
  }
  const number = nextNumber(folder);
  if (number > 9999) return refuse("There is no free record number.");
  const record = `decisions/${String(number).padStart(4, "0")}-detach-from-kit.md`;
  if (existsSync(join(root, record))) return refuse(`${record} already exists.`);

  // The answers file keeps its text; only a line is added at the end.
  const answersPath = join(root, ".copier-answers.yml");
  const hadAnswers = existsSync(answersPath);
  let answersText;
  let commit = "";
  if (hadAnswers) {
    // The bytes are kept as they are: edits are made on a byte-for-byte text (latin1) and the patterns
    // are plain ASCII, so a comment that is not UTF-8 survives.
    const original = readFileSync(answersPath).toString("latin1");
    let answers;
    try {
      answers = parseYaml(readFileSync(answersPath, "utf8"), { uniqueKeys: true });
    } catch {
      return refuse(".copier-answers.yml is not valid YAML. Fix it before detaching.");
    }
    if (answers === null || typeof answers !== "object" || Array.isArray(answers)) {
      return refuse(".copier-answers.yml is not a map of answers. Fix it before detaching.");
    }
    commit = typeof answers._commit === "string" ? answers._commit : "";
    if (answers._detached === true) {
      answersText = original;
    } else if ("_detached" in answers) {
      // `_detached: false` (or any other value) is rewritten in place, so the file says true.
      answersText = original.replace(/^_detached:.*$/m, "_detached: true");
      if (!/^_detached: true$/m.test(answersText)) {
        return refuse(
          ".copier-answers.yml has a _detached entry that cannot be rewritten as a plain line. Change it to _detached: true by hand, commit, and run this again.",
        );
      }
    } else {
      answersText = `${original}${original === "" || original.endsWith("\n") ? "" : "\n"}_detached: true\n`;
    }
  }

  const date = localDate(now);
  // The check refuses a record dated before 2024-01-01, so a wrong clock would write a record it refuses.
  if (date < "2024-01-01") {
    return refuse(
      `This computer's date reads ${date}, which cannot be right. Fix the clock before detaching.`,
    );
  }
  // `ruleRemoved` belongs to a tracked app, so it goes; the earlier removal record stays on disk.
  const { ruleRemoved: _ruleRemoved, ...kept } = app;
  const nextManifest = { ...kept, upstream: "standalone", detached: { on: date, record } };
  const check = parseKitApp(kitAppText(nextManifest), {
    kitFiles: snapshot.ok ? Object.keys(snapshot.snapshot.files) : [],
  });
  if (!check.ok)
    return refuse(`The detached kit-app.json would be invalid: ${check.problems.join("; ")}.`);

  const recordText = detachRecordText({
    date,
    approvedBy: parsed.approvedBy,
    reason: parsed.reason,
    kit: app.kit,
    commit,
    hadAnswers,
  });
  const changes = [
    ["kit-app.json", kitAppText(nextManifest), 'Changed kit-app.json ("upstream": "standalone")'],
    ...(hadAnswers
      ? [
          [
            ".copier-answers.yml",
            Buffer.from(answersText, "latin1"),
            "Changed .copier-answers.yml (_detached: true)",
          ],
        ]
      : []),
    [
      "AGENTS.md",
      withDetachedNote(agents, detachedNote({ date, record })),
      "Changed AGENTS.md (the rule block is now a one-line note)",
    ],
  ];

  if (parsed.dryRun) {
    write(
      [
        "kit:detach: dry run; nothing written.",
        `Would write ${record}`,
        ...changes.map(([, , line]) => line.replace(/^Changed/, "Would change")),
        "",
        recordText,
      ].join("\n"),
    );
    return 0;
  }

  // Every text is built. Writing is all or nothing: each file goes to a temporary name beside its
  // target, the record is created exclusively, then the temporaries are renamed into place. Any
  // failure removes what was written (a write that failed part-way included) and puts back what was
  // renamed, from the original bytes, so a failed run leaves the tree as it found it. When the
  // rollback itself fails, the message names every path left behind.
  const originals = new Map(
    ["kit-app.json", ...(hadAnswers ? [".copier-answers.yml"] : []), "AGENTS.md"].map((path) => [
      path,
      readFileSync(join(root, path)),
    ]),
  );
  const recordPath = join(root, record);
  const created = [];
  const renamed = [];
  let madeFolder = false;
  let recordExists = false;
  try {
    if (!existsSync(folder)) {
      fileSystem.mkdirSync(folder, { recursive: true });
      madeFolder = true;
    }
    // Exclusive create: an existing record is never overwritten, and a second run at once refuses.
    try {
      fileSystem.writeFileSync(recordPath, recordText, { flag: "wx" });
    } catch (error) {
      if (error?.code === "EEXIST") recordExists = true;
      else created.push(recordPath);
      throw error;
    }
    created.push(recordPath);
    const temporaries = changes.map(([path]) => `${join(root, path)}.tmp-${process.pid}`);
    for (const [at, [, text]] of changes.entries()) {
      created.push(temporaries[at]);
      fileSystem.writeFileSync(temporaries[at], text);
    }
    for (const [at, [path]] of changes.entries()) {
      fileSystem.renameSync(temporaries[at], join(root, path));
      created.splice(created.indexOf(temporaries[at]), 1);
      renamed.push(path);
    }
  } catch (error) {
    const left = [];
    for (const path of renamed) {
      // Each file goes back through a temporary file and a rename, so it is never half restored.
      const target = join(root, path);
      const temporary = `${target}.restore-${process.pid}`;
      try {
        fileSystem.writeFileSync(temporary, originals.get(path));
        fileSystem.renameSync(temporary, target);
      } catch {
        left.push(path);
        try {
          fileSystem.rmSync(temporary, { force: true });
        } catch {
          left.push(relative(root, temporary));
        }
      }
    }
    for (const path of created) {
      try {
        // A folder where a temporary file should go was there before: it is not ours to remove.
        if (!existsSync(path) || lstatSync(path).isDirectory()) continue;
        fileSystem.rmSync(path, { force: true });
      } catch {
        left.push(relative(root, path));
      }
    }
    if (madeFolder && left.length === 0) {
      try {
        fileSystem.rmSync(folder, { recursive: true, force: true });
      } catch {
        left.push("decisions");
      }
    }
    if (recordExists && left.length === 0) return refuse(`${record} already exists.`);
    return refuse(
      left.length > 0
        ? `The detach failed (${error?.message}) and could not be rolled back. Left behind or not restored: ${left.join(", ")}. Put the tracked files back with git restore, and delete any other file listed, before you do anything else.`
        : `The detach failed (${error?.message}). Nothing was changed.`,
    );
  }
  write(
    [
      "kit:detach: this app is now a standalone repository.",
      `Wrote ${record}`,
      ...changes.map(([, , line]) => line),
      `Review these ${changes.length + 1} files with the person and commit them together, as one commit of their own.`,
    ].join("\n"),
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(
    runDetach({
      root: fileURLToPath(new URL("../../", import.meta.url)),
      argv: process.argv.slice(2),
    }),
  );
}
