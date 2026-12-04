// The upgradability check. One checker for the kit, an overlay of it, and every app made from it.
//   vp run kit:upstream-check [-- --json]        (kit:overlay-check is the same command)
//   vp run kit:overlay-check -- --outgoing <rev> check one commit is safe to send to the kit (overlays)
//
// In an app it fails when a file the kit ships was edited, so the app can take every kit release.
// The app lists what it owns in kit-app.json. In the kit and in an overlay it checks that
// tooling/kit/kit-files.json (the kit's description of its own files) is current. Exit 0: passed.
// Exit 1: failed. Exit 2: could not check. Design: docs/design/stay-upgradable.md, section 1.8.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BUILT_IN_OWNED,
  coveredBy,
  detachSentence,
  normaliseText,
  parseKitApp,
  parseRuleBlock,
  readDecisionRecord,
  recordDateProblems,
  recordLinkProblems,
  removalSentence,
  reservedEntry,
  RULE_BEGIN,
  RULE_END,
} from "@secretcity/baseline-check/upgradability";
import { parse as parseYaml } from "yaml";
import {
  GENERATED,
  GENERATED_BLOCKS,
  GENERATED_LINES,
  outgoingProblems,
  overlayPathProblems,
  overlayProblems,
  parseOverlay,
  withoutBlock,
  withoutLines,
} from "./check-overlay.mjs";
import {
  digestOf,
  modeOf,
  NOT_THE_KIT,
  readSnapshot,
  snapshotFreshness,
  SNAPSHOT_PATH,
  staleText,
} from "./kit-files.mjs";
import { KIT_ONLY_SCRIPTS, KIT_ONLY_WORKSPACE_ENTRY } from "./kit-only.mjs";
import { APP_GENERATED_EXTRA, IDENTITY_FILES, tagFromCommit } from "./kit-app.mjs";
import { applyFrameSource, readFrameSettings } from "./sync-frame-settings.mjs";

const PREFIX = "kit:upstream-check:";
const RECORD_LIMIT_BYTES = 64 * 1024;
const HEADERS_PATH = "apps/web/public/_headers";
const RELEASE_TAG_SHAPE = /^v\d+\.\d+\.\d+$/;

const THREE_WAYS = `Kit files stay as the kit ships them, so that the app can take every kit release. Three ways forward:
1. Move the change into a file the app owns (kit-app.json "paths"; docs/upgrades.md says where each kind of change goes), and put the kit file back as the kit ships it.
2. Set an option or use an extension point the kit already has (docs/upgrades.md). If none fits, put the kit file back and propose the option for the kit.
3. Ask the person whether to detach. Detaching makes the app a standalone repository with no further direct update support from the kit, and only the person can approve it: vp run kit:detach -- --approved-by "<name>" --reason "<one line>". Never detach to make this check pass.`;

/** Finding codes that name one file the app changed (they are counted in "N kit file(s) differ"). */
const FILE_CODES = new Set([
  "kit-file-changed",
  "kit-file-deleted",
  "kit-file-replaced-by-link",
  "kit-file-renamed-case",
  "added-outside-paths",
  "owned-link-escapes",
  "values-outside-keys",
  "values-kit-entry-removed",
  "generated-block-edited",
  "generated-lines-edited",
  "generated-headers-edited",
  "rule-block-edited",
]);

const WHAT_HAPPENED = {
  "kit-file-changed": "changed",
  "kit-file-deleted": "deleted",
  "kit-file-replaced-by-link": "replaced by a symbolic link",
  "added-outside-paths": "added",
  "owned-link-escapes": "changed",
};

const git = (root, args, options = {}) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    ...options,
  });

function lstatOrUndefined(path) {
  try {
    return lstatSync(path);
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// Structured comparisons (values, additive keys)

const isMap = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function parseByName(path, text) {
  return path.endsWith(".json") ? JSON.parse(text) : parseYaml(text ?? "", { uniqueKeys: true });
}

function deleteKey(object, dotted) {
  const parts = dotted.split(".");
  let node = object;
  for (const part of parts.slice(0, -1)) {
    if (!isMap(node)) return;
    node = node[part];
  }
  if (isMap(node)) delete node[parts.at(-1)];
}

function getKey(object, dotted) {
  let node = object;
  for (const part of dotted.split(".")) {
    if (!isMap(node) || !Object.hasOwn(node, part)) return undefined;
    node = node[part];
  }
  return node;
}

const stable = (value) =>
  JSON.stringify(value, (_key, item) =>
    isMap(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  );

/**
 * An app made by `kit:init` lacks the kit's eval commands and workspace entry (kit-only.mjs). Take
 * exactly those out of the kit's side where the app's side lacks them, so their absence is no
 * difference; their presence, changed or not, is compared as every other entry is.
 */
function withoutKitOnlyEntries(path, before, after) {
  if (path === "package.json" && isMap(before.scripts)) {
    for (const script of KIT_ONLY_SCRIPTS) {
      if (!isMap(after.scripts) || !Object.hasOwn(after.scripts, script)) {
        delete before.scripts[script];
      }
    }
  }
  if (path === "pnpm-workspace.yaml" && Array.isArray(before.packages)) {
    if (!Array.isArray(after.packages) || !after.packages.includes(KIT_ONLY_WORKSPACE_ENTRY)) {
      before.packages = before.packages.filter((entry) => entry !== KIT_ONLY_WORKSPACE_ENTRY);
    }
  }
}

/** `undefined` when the app's version of a values file differs only in the keys it may set; else the finding. */
export function valuesDifference(path, kitText, appText, keys) {
  let before;
  let after;
  try {
    before = parseByName(path, kitText) ?? {};
    after = parseByName(path, appText) ?? {};
  } catch {
    return { code: "kit-file-changed", reason: "it could not be read as the kind of file it is" };
  }
  withoutKitOnlyEntries(path, before, after);
  for (const key of keys.filter((entry) => entry.endsWith(".+"))) {
    const mapKey = key.slice(0, -2);
    const kitMap = getKey(before, mapKey);
    const appMap = getKey(after, mapKey);
    if (isMap(kitMap)) {
      for (const [name, value] of Object.entries(kitMap)) {
        if (!isMap(appMap) || stable(appMap[name]) !== stable(value)) {
          return {
            code: "values-kit-entry-removed",
            reason: `the kit's entry ${mapKey}.${name} was removed or changed; the app may only add entries under ${mapKey}`,
          };
        }
      }
    }
    deleteKey(before, mapKey);
    deleteKey(after, mapKey);
  }
  for (const key of keys.filter((entry) => !entry.endsWith(".+"))) {
    deleteKey(before, key);
    deleteKey(after, key);
  }
  if (stable(before) === stable(after)) return undefined;
  return {
    code: "values-outside-keys",
    reason: `the app may set only ${keys.join(", ")} in it, and this change is outside them`,
  };
}

/** The rule block's lines removed, and runs of blank lines collapsed, so how a person deleted it does not matter. */
function withoutRuleBlock(text) {
  const lines = normaliseText(text).split("\n");
  const begin = lines.indexOf(RULE_BEGIN);
  const end = lines.indexOf(RULE_END);
  const kept =
    begin !== -1 && end > begin ? [...lines.slice(0, begin), ...lines.slice(end + 1)] : lines;
  return kept
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------------------------------------------------------------------------------------------
// The app check

/** Reads a decision record from disk: `{ problems, deciders, date, path, kind }`. Every run that names a record reads it here. */
function readRecord(root, kind, path, on) {
  const absolute = join(root, path);
  const stat = lstatOrUndefined(absolute);
  const failed = (problem) => ({ problems: [problem], deciders: [], date: undefined, path, kind });
  // The file and every folder above it must be real: a link could point outside the repository.
  const linked = recordLinkProblems(
    path,
    (entry) => lstatOrUndefined(join(root, entry))?.isSymbolicLink() === true,
  );
  if (linked.length > 0) return failed(linked[0]);
  if (stat && stat.size > RECORD_LIMIT_BYTES)
    return failed(`the record ${path} is larger than 64 KiB`);
  const text = stat?.isFile() ? readFileSync(absolute, "utf8") : undefined;
  const record = { ...readDecisionRecord(kind, path, text), path, kind };
  if (on !== undefined && record.problems.length === 0) {
    record.problems.push(
      ...recordDateProblems(record, on, path, kind === "detach" ? "detached.on" : "ruleRemoved.on"),
    );
  }
  return record;
}

/** The part of a record the reports carry: who decided, when, and where it is. */
const recordSummary = (record) => ({
  kind: record.kind,
  path: record.path,
  deciders: record.deciders,
  date: record.date,
});

/** The path in the repository's own `core.excludesFile` (local config only), or `undefined`. */
function localExcludesFile(root) {
  try {
    const value = git(root, ["config", "--local", "--get", "core.excludesFile"], {
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (value === "") return undefined;
    return resolve(root, value.startsWith("~/") ? join(homedir(), value.slice(2)) : value);
  } catch {
    return undefined;
  }
}

/** The files to examine: the snapshot's, the ones Git lists, and any Git hides through .git/info/exclude or the repository's core.excludesFile. */
function listTree(root) {
  const excludesFile = localExcludesFile(root);
  const listed = new Set(
    git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
      .split("\0")
      .filter(Boolean),
  );
  const hidden = [];
  try {
    const ignored = git(root, [
      "ls-files",
      "-z",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory",
    ])
      .split("\0")
      .filter(Boolean);
    if (ignored.length > 0) {
      const verbose = git(root, ["check-ignore", "-v", "-z", "--stdin"], {
        input: `${ignored.join("\0")}\0`,
      }).split("\0");
      for (let at = 0; at + 3 < verbose.length; at += 4) {
        // Only the repository's own exclude files: a person's global ignore list is not the repository's.
        const source = verbose[at] ?? "";
        if (
          /(^|\/)info\/exclude$/.test(source) ||
          (excludesFile !== undefined && source !== "" && resolve(root, source) === excludesFile)
        ) {
          hidden.push((verbose[at + 3] ?? "").replace(/\/$/, ""));
        }
      }
    }
  } catch {
    // check-ignore exits 1 when nothing matches.
  }
  return { listed, hidden };
}

/** The forge a Git origin's host says (`github` or `gitlab`), or `undefined` when there is no origin or its host says neither. */
function originForge(root) {
  try {
    const url = git(root, ["remote", "get-url", "origin"], {
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    const host = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)/i.exec(url)?.[1]?.toLowerCase();
    if (host === undefined) return undefined;
    if (host === "github.com" || host.endsWith(".github.com")) return "github";
    if (host === "gitlab.com" || host.startsWith("gitlab.")) return "gitlab";
    return undefined;
  } catch {
    return undefined;
  }
}

function forgeFindings({ root, ownForge, snapshot }) {
  const found = [];
  const mismatch = (path, reason) =>
    found.push({ path, code: "forge-mismatch", severity: "error", reason });
  const answersText = lstatOrUndefined(join(root, ".copier-answers.yml"))?.isFile()
    ? readFileSync(join(root, ".copier-answers.yml"), "utf8")
    : undefined;
  let answered;
  try {
    answered = answersText === undefined ? undefined : parseYaml(answersText)?.forge;
  } catch {
    answered = undefined;
  }
  if (typeof answered === "string" && answered !== ownForge) {
    mismatch(
      "service.yaml",
      `service.yaml forge is ${ownForge}, but .copier-answers.yml forge is ${answered}. The forge is where the repository lives, not an option that removes the other forge's files`,
    );
  }
  const origin = originForge(root);
  if (origin !== undefined && origin !== ownForge) {
    mismatch(
      "service.yaml",
      `service.yaml forge is ${ownForge}, but the Git origin is on ${origin}. The forge is where the repository lives`,
    );
  }
  for (const entry of snapshot.forgeFiles?.[ownForge] ?? []) {
    const folder = entry.endsWith("/");
    const present = folder
      ? lstatOrUndefined(join(root, entry.slice(0, -1)))?.isDirectory() === true
      : lstatOrUndefined(join(root, entry)) !== undefined;
    if (!present) {
      found.push({
        path: entry,
        code: "forge-ci-missing",
        severity: "error",
        reason: `the CI file of this app's forge (${ownForge}) is missing, and it is the file that runs vp run ready`,
      });
    }
  }
  return found;
}

function appFindings({ root, manifest, snapshot, block, recordedRemoval }) {
  const { listed, hidden } = listTree(root);
  const snapshotPaths = Object.keys(snapshot.files);
  const snapshotSet = new Set(snapshotPaths);
  const lowerListed = new Map();
  for (const path of listed) lowerListed.set(path.toLowerCase(), path);

  const serviceText = (() => {
    try {
      return readFileSync(join(root, "service.yaml"), "utf8");
    } catch {
      return "";
    }
  })();
  const ownForge = /^forge: *(\w+)/m.exec(serviceText)?.[1] ?? "github";
  const otherForgeFiles = Object.entries(snapshot.forgeFiles ?? {})
    .filter(([forge]) => forge !== ownForge)
    .flatMap(([, entries]) => entries);

  // _headers is the kit's text with the app's frame source applied; nothing else may differ (below).
  const generated = [...GENERATED, ...APP_GENERATED_EXTRA].filter(
    (entry) => entry !== HEADERS_PATH,
  );
  const isGenerated = (path) => generated.some((entry) => path.startsWith(entry));
  const isOwned = (path) =>
    BUILT_IN_OWNED.includes(path) || manifest.paths.some((entry) => coveredBy(path, entry));
  const ruleEnforced = block.state !== "removed" || !recordedRemoval;

  const findings = forgeFindings({ root, ownForge, snapshot });
  const add = (path, code, reason) =>
    findings.push({ path, code, severity: ruleEnforced ? "error" : "warning", reason });
  const notCovered = 'no entry in kit-app.json "paths" covers it';

  const renamedTo = new Set();
  const examined = new Set([...snapshotPaths, ...listed]);
  for (const path of [...examined].sort()) {
    if (renamedTo.has(path)) continue;
    const expected = snapshot.files[path];
    const reserved = reservedEntry(path, snapshotPaths);
    const reservedReason =
      reserved && `it is always the kit's (${reserved}), even inside an owned folder`;

    if (!reserved) {
      if (isOwned(path)) {
        const stat = lstatOrUndefined(join(root, path));
        if (stat?.isSymbolicLink()) {
          const target = readlinkSync(join(root, path));
          const resolved = isAbsolute(target) ? target : resolve(root, dirname(path), target);
          const from = relative(root, resolved);
          if (from === ".." || from.startsWith("..") || isAbsolute(from)) {
            findings.push({
              path,
              code: "owned-link-escapes",
              severity: "error",
              reason: "a symbolic link in an owned path points outside the repository",
            });
          }
        }
        continue;
      }
      if (isGenerated(path)) continue;
    }

    // Absent: renamed by letter case, the other forge's CI, or deleted.
    const wasListed = listed.has(path);
    if (expected !== undefined && !wasListed) {
      const variant = lowerListed.get(path.toLowerCase());
      if (variant !== undefined && variant !== path) {
        renamedTo.add(variant);
        findings.push({
          path,
          code: "kit-file-renamed-case",
          severity: ruleEnforced ? "error" : "warning",
          reason: reservedReason ?? notCovered,
          now: variant,
        });
        continue;
      }
    }
    const stat = lstatOrUndefined(join(root, path));
    if (!stat) {
      if (expected === undefined) continue;
      if (otherForgeFiles.some((entry) => coveredBy(path, entry))) continue;
      add(path, "kit-file-deleted", reservedReason ?? notCovered);
      continue;
    }
    if (expected === undefined) {
      if (stat.isDirectory()) continue;
      add(path, "added-outside-paths", reservedReason ?? notCovered);
      continue;
    }

    // Structured files
    const structured = (() => {
      if (path === "AGENTS.md") return "agents";
      if (IDENTITY_FILES.includes(path)) return "identity";
      if (Object.hasOwn(GENERATED_BLOCKS, path)) return "block";
      if (Object.hasOwn(GENERATED_LINES, path)) return "lines";
      if (path === HEADERS_PATH) return "headers";
      if (!reserved && Object.hasOwn(manifest.values, path)) return "values";
      return undefined;
    })();
    if (structured !== undefined && stat.isFile() && expected.text !== undefined) {
      const current = normaliseText(readFileSync(join(root, path), "utf8"));
      const kitText = normaliseText(expected.text);
      if (structured === "agents") {
        if (block.state === "malformed") continue; // reported once, as rule-block-malformed
        if (block.state === "removed") {
          if (
            withoutRuleBlock(withoutBlock(current, GENERATED_BLOCKS[path])) !==
            withoutRuleBlock(withoutBlock(kitText, GENERATED_BLOCKS[path]))
          ) {
            add(path, "kit-file-changed", notCovered);
          }
          continue;
        }
        if (current === kitText) continue;
        // The index of the app's own docs and skills differs from the kit's; agents:check holds it.
        if (
          withoutBlock(current, GENERATED_BLOCKS[path]) ===
          withoutBlock(kitText, GENERATED_BLOCKS[path])
        ) {
          continue;
        }
        const kitBlock = parseRuleBlock(kitText);
        if (
          block.state === "present" &&
          kitBlock.state === "present" &&
          block.text !== kitBlock.text
        ) {
          add(
            path,
            "rule-block-edited",
            "the stay-upgradable rule block stays exactly as the kit ships it while it is present",
          );
        } else {
          add(path, "kit-file-changed", notCovered);
        }
        continue;
      }
      if (structured === "identity") {
        const kitId = /^id: (.+)$/m
          .exec(normaliseText(snapshot.files["service.yaml"]?.text ?? ""))?.[1]
          ?.trim();
        const appId = /^id: (.+)$/m.exec(serviceText)?.[1]?.trim();
        const renamed = kitId && appId ? kitText.replaceAll(kitId, appId) : kitText;
        if (renamed !== current) add(path, "kit-file-changed", notCovered);
        continue;
      }
      if (structured === "block") {
        if (
          withoutBlock(kitText, GENERATED_BLOCKS[path]) !==
          withoutBlock(current, GENERATED_BLOCKS[path])
        ) {
          add(
            path,
            "generated-block-edited",
            `only the generated block between ${GENERATED_BLOCKS[path][0]} and ${GENERATED_BLOCKS[path][1]} may differ`,
          );
        }
        continue;
      }
      if (structured === "headers") {
        let wanted = kitText;
        try {
          wanted = normaliseText(
            applyFrameSource(kitText, readFrameSettings(serviceText).dockOrigin),
          );
        } catch {
          // The frame settings cannot be read: compare with the kit's text as it ships.
        }
        if (wanted !== current) {
          add(
            path,
            "generated-headers-edited",
            "it may differ from the kit's only in the frame-src that vp run frame:generate sets from service.yaml frame; an app that needs more origins needs a future kit option, not an edit",
          );
        }
        continue;
      }
      if (structured === "lines") {
        if (
          withoutLines(kitText, GENERATED_LINES[path]) !==
          withoutLines(current, GENERATED_LINES[path])
        ) {
          add(path, "generated-lines-edited", "only the lines brand:generate writes may differ");
        }
        continue;
      }
      const difference = valuesDifference(path, kitText, current, manifest.values[path]);
      if (difference) add(path, difference.code, difference.reason);
      continue;
    }

    // Everything else is the kit's: the same bytes, or the same link.
    if (expected.link !== undefined) {
      const same = stat.isSymbolicLink() && readlinkSync(join(root, path)) === expected.link;
      if (!same) add(path, "kit-file-changed", reservedReason ?? notCovered);
      continue;
    }
    if (stat.isSymbolicLink()) {
      add(path, "kit-file-replaced-by-link", reservedReason ?? notCovered);
      continue;
    }
    let digest;
    try {
      digest = digestOf(readFileSync(join(root, path)));
    } catch {
      add(path, "kit-file-changed", "it could not be read");
      continue;
    }
    if (digest !== expected.sha256) add(path, "kit-file-changed", reservedReason ?? notCovered);
  }

  for (const path of hidden) {
    if (isOwned(path)) continue;
    if (snapshotSet.has(path)) continue;
    add(
      path,
      "added-outside-paths",
      'it is hidden from Git by .git/info/exclude or the repository\'s core.excludesFile, and no entry in kit-app.json "paths" covers it',
    );
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------
// Text

function fileLine(item) {
  const happened =
    item.code === "kit-file-renamed-case"
      ? `renamed by letter case (now ${item.now})`
      : (WHAT_HAPPENED[item.code] ?? "changed");
  const prefix = item.severity === "warning" ? "warning: " : "";
  if (item.code === "added-outside-paths") {
    return `${prefix}- ${item.path}: added. It is not the app's because ${item.reason}.`;
  }
  if (item.code === "owned-link-escapes") {
    return `${prefix}- ${item.path}: changed. It is refused because ${item.reason}.`;
  }
  return `${prefix}- ${item.path}: ${happened}. It is the kit's because ${item.reason}.`;
}

/** The report's text for an app, and the stream it goes to. */
function appText({ manifest, state, findings, exitCode, record }) {
  const files = findings.filter((item) => FILE_CODES.has(item.code));
  const lines = [];
  const others = findings.filter(
    (item) => !FILE_CODES.has(item.code) && item.code !== "rule-block-removed",
  );
  for (const item of others)
    lines.push(item.code === "tag-mismatch" ? item.reason : `${PREFIX} ${item.reason}`);
  const removed = findings.find((item) => item.code === "rule-block-removed");
  const tag = manifest.kit.tag;
  const repository = manifest.kit.repository;
  if (state === "tracked-rule-removed" && removed?.severity === "warning") {
    if (files.length === 0) {
      lines.push(
        `${PREFIX} warning: the stay-upgradable rule block is not in AGENTS.md. ${removalSentence(record, record.path)} Drift is reported but does not fail. No kit file differs from ${tag}.`,
      );
    } else {
      lines.push(
        `${PREFIX} warning: the stay-upgradable rule block is not in AGENTS.md. ${removalSentence(record, record.path)} Drift is reported but does not fail. ${files.length} kit file(s) differ from ${tag} of ${repository}:`,
      );
      lines.push(...files.map(fileLine));
      lines.push(
        "The rule was removed on the record above. Restoring the block from the kit makes these errors again.",
      );
    }
    return { stream: "out", lines };
  }
  if (removed) lines.push(`${PREFIX} ${removed.reason}`);
  if (record && state !== "tracked-rule-removed" && record.kind === "remove-rule") {
    lines.push(`${PREFIX} ${removalSentence(record, record.path)}`);
  }
  if (files.length > 0) {
    lines.push(
      `${PREFIX} this app takes kit releases, and ${files.length} kit file(s) differ from ${tag} of ${repository}:`,
    );
    lines.push(...files.map(fileLine), "", THREE_WAYS);
  } else if (exitCode === 0) {
    const values = Object.keys(manifest.values).join(", ") || "no kit file";
    lines.push(
      `${PREFIX} no kit file differs from ${tag}: ${manifest.paths.length} owned path(s), values in ${values}.`,
    );
  }
  return { stream: exitCode === 0 ? "out" : "err", lines };
}

// ---------------------------------------------------------------------------------------------
// Modes

function checkApp(root) {
  const text = readFileSync(join(root, "kit-app.json"), "utf8");
  const snapshotRead = readSnapshot(root);
  const parsed = parseKitApp(text, {
    kitFiles: snapshotRead.ok ? Object.keys(snapshotRead.snapshot.files) : [],
    isLink: (path) => lstatOrUndefined(join(root, path))?.isSymbolicLink() === true,
  });
  if (!parsed.ok) {
    return {
      state: "invalid",
      kit: null,
      findings: parsed.problems.map((problem) => ({
        path: "kit-app.json",
        code: "manifest-invalid",
        severity: "error",
        reason: problem,
      })),
      exitCode: 1,
      stream: "err",
      lines: [`${PREFIX} kit-app.json is invalid: ${parsed.problems.join("; ")}.`],
    };
  }
  const manifest = parsed.value;
  if (manifest.upstream === "standalone") {
    const detached = readRecord(root, "detach", manifest.detached.record, manifest.detached.on);
    const problems = detached.problems;
    if (problems.length > 0) {
      return {
        state: "invalid",
        kit: manifest.kit,
        findings: problems.map((problem) => ({
          path: manifest.detached.record,
          code: "manifest-invalid",
          severity: "error",
          reason: problem,
        })),
        exitCode: 1,
        stream: "err",
        lines: [
          `${PREFIX} this app says it is standalone, but its detach decision record is not valid: ${problems.join("; ")}. Detaching is the person's decision, and only \`vp run kit:detach\` writes the record. Restore it from Git history.`,
        ],
      };
    }
    // A standalone app has no rule block: the note `kit:detach` writes (or nothing) stands in its place.
    const agentsFile = join(root, "AGENTS.md");
    const standaloneBlock = parseRuleBlock(
      existsSync(agentsFile) ? readFileSync(agentsFile, "utf8") : undefined,
    );
    const blockProblems =
      standaloneBlock.state === "malformed"
        ? standaloneBlock.problems.map((item) => item.problem)
        : standaloneBlock.state === "present"
          ? ["the rule block says the app takes kit releases, but kit-app.json says standalone"]
          : standaloneBlock.state === "detached" &&
              standaloneBlock.record !== manifest.detached.record
            ? [
                `the detached note names ${standaloneBlock.record}, but kit-app.json names ${manifest.detached.record}`,
              ]
            : [];
    if (blockProblems.length > 0) {
      const reason = `the stay-upgradable rule block in AGENTS.md is malformed: ${blockProblems.join("; ")}. A standalone app keeps the one-line note vp run kit:detach writes, and no rule block; restore AGENTS.md or kit-app.json from Git history`;
      return {
        state: "invalid",
        kit: manifest.kit,
        record: recordSummary(detached),
        findings: [{ path: "AGENTS.md", code: "rule-block-malformed", severity: "error", reason }],
        exitCode: 1,
        stream: "err",
        lines: [`${PREFIX} ${reason}.`],
      };
    }
    return {
      state: "standalone",
      kit: manifest.kit,
      record: recordSummary(detached),
      findings: [],
      exitCode: 0,
      stream: "out",
      lines: [
        `${PREFIX} ${detachSentence(detached, detached.path)} It takes no kit releases, so there is nothing to check.`,
      ],
    };
  }

  // Tracked: needs Git and the snapshot.
  try {
    if (
      git(root, ["rev-parse", "--show-prefix"], { stdio: ["ignore", "pipe", "ignore"] }).trim() !==
      ""
    ) {
      throw new Error("inside another repository");
    }
  } catch {
    return cannot(
      manifest,
      `${PREFIX} cannot check: this folder is not a Git repository. Run git init and commit the copy first.`,
    );
  }
  if (!snapshotRead.ok) {
    return cannot(
      manifest,
      `${PREFIX} cannot check: ${SNAPSHOT_PATH} is missing or unreadable (${snapshotRead.why}). It is the kit's description of the files it ships; restore it from Git history, or take the kit release again with copier update.`,
    );
  }

  const agentsPath = join(root, "AGENTS.md");
  const block = parseRuleBlock(
    existsSync(agentsPath) ? readFileSync(agentsPath, "utf8") : undefined,
  );
  let recordedRemoval = false;
  const extra = [];
  // Every run with a ruleRemoved entry reads its record, whatever the block looks like.
  const removalRecord = manifest.ruleRemoved
    ? readRecord(root, "remove-rule", manifest.ruleRemoved.record, manifest.ruleRemoved.on)
    : undefined;
  if (removalRecord && removalRecord.problems.length > 0 && block.state !== "removed") {
    extra.push({
      path: removalRecord.path,
      code: "manifest-invalid",
      severity: "error",
      reason: `kit-app.json names the rule-removal record ${removalRecord.path}, and ${removalRecord.problems.join("; ")}. A removal record names who decided and when; restore it from Git history`,
    });
  }
  if (removalRecord && removalRecord.problems.length === 0 && block.state === "present") {
    extra.push({
      path: "kit-app.json",
      code: "rule-removal-block-present",
      severity: "warning",
      reason:
        "kit-app.json records a rule removal, but the rule block is in AGENTS.md. Remove ruleRemoved from kit-app.json, or remove the block with the person's approval",
    });
  }
  if (block.state === "removed") {
    const removal = manifest.ruleRemoved;
    const problems = removalRecord
      ? removalRecord.problems
      : ["kit-app.json has no ruleRemoved record"];
    recordedRemoval = problems.length === 0;
    extra.push({
      path: "AGENTS.md",
      code: "rule-block-removed",
      severity: recordedRemoval ? "warning" : "error",
      reason: recordedRemoval
        ? "the stay-upgradable rule block is not in AGENTS.md; the person removed it, and the record says so"
        : `the stay-upgradable rule block is not in AGENTS.md, and ${problems.join("; ")}. Only the person may remove the rule, and only with a dated decision record that names them (docs/upgrades.md: vp run kit:remove-rule). Put the block back exactly as the kit ships it; never remove it to make a check pass.`,
    });
  } else if (block.state === "malformed" || block.state === "detached") {
    const problems =
      block.state === "detached"
        ? ["a detached note in a tracked app"]
        : block.problems.map((item) => item.problem);
    extra.push({
      path: "AGENTS.md",
      code: "rule-block-malformed",
      severity: "error",
      reason: `the stay-upgradable rule block in AGENTS.md is malformed: ${problems.join("; ")}. Put the block back exactly as the kit ships it, between ${RULE_BEGIN} and ${RULE_END}. If the person chose to remove the rule, they record that first with vp run kit:remove-rule; do not edit the markers by hand.`,
    });
  }

  const answersPath = join(root, ".copier-answers.yml");
  if (existsSync(answersPath)) {
    try {
      const commit = tagFromCommit(parseYaml(readFileSync(answersPath, "utf8"))?._commit);
      if (commit !== undefined && commit !== manifest.kit.tag) {
        extra.push({
          path: ".copier-answers.yml",
          code: "tag-mismatch",
          severity: "error",
          reason: `kit-app.json kit.tag is ${manifest.kit.tag}, but .copier-answers.yml _commit is ${commit}. After copier update, set kit.tag to the release it took. An app updates only to a release tag: run copier update --vcs-ref vX.Y.Z (a commit or a branch is not a release).`,
        });
      }
    } catch {
      // An unreadable answers file has no _commit to compare.
    }
  }

  const findings = [
    ...extra,
    ...appFindings({ root, manifest, snapshot: snapshotRead.snapshot, block, recordedRemoval }),
  ];
  const failed = findings.some((item) => item.severity === "error");
  const state =
    block.state === "removed"
      ? "tracked-rule-removed"
      : block.state === "present"
        ? "tracked"
        : "tracked-rule-malformed";
  const record =
    removalRecord && removalRecord.problems.length === 0 ? recordSummary(removalRecord) : undefined;
  const result = { state, kit: manifest.kit, record, findings, exitCode: failed ? 1 : 0 };
  return { ...result, ...appText({ manifest, ...result }) };
}

function cannot(manifest, line) {
  return {
    state: "tracked",
    kit: manifest.kit,
    findings: [],
    exitCode: 2,
    stream: "err",
    lines: [line],
  };
}

function readOverlay(root) {
  try {
    return { overlay: parseOverlay(readFileSync(join(root, "kit-overlay.json"), "utf8")) };
  } catch (error) {
    return { error: error.message };
  }
}

function checkOverlay(root, outgoing) {
  const loaded = readOverlay(root);
  if (loaded.error) {
    return {
      state: "invalid",
      kit: null,
      findings: [
        {
          path: "kit-overlay.json",
          code: "manifest-invalid",
          severity: "error",
          reason: loaded.error,
        },
      ],
      exitCode: 1,
      stream: "err",
      lines: [`${PREFIX} ${loaded.error}`],
    };
  }
  const { overlay } = loaded;
  const { tag, remote } = overlay.core;
  if (!RELEASE_TAG_SHAPE.test(tag)) {
    return invalid(
      "manifest-invalid",
      "kit-overlay.json",
      `${PREFIX} core.tag must be a release tag such as v1.2.0.`,
    );
  }
  try {
    git(root, ["rev-parse", "--verify", "--quiet", `${tag}^{commit}`], {
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return {
      state: "overlay",
      kit: null,
      findings: [],
      exitCode: 2,
      stream: "err",
      lines: [
        `${PREFIX} cannot check: the kit release ${tag} is not in this clone. Run \`git fetch ${remote} --tags\`, then run this again.`,
      ],
    };
  }
  // The paths are held to what the kit release ships as ownable: its own migrations and themes are the kit's.
  const releaseFiles = git(root, ["ls-tree", "-r", "--name-only", `${tag}^{commit}`])
    .split("\n")
    .filter(Boolean);
  const pathProblems = overlayPathProblems(overlay.paths, releaseFiles);
  if (pathProblems.length > 0) {
    return {
      state: "invalid",
      kit: null,
      findings: pathProblems.map((reason) => ({
        path: "kit-overlay.json",
        code: "manifest-invalid",
        severity: "error",
        reason,
      })),
      exitCode: 1,
      stream: "err",
      lines: [`${PREFIX} kit-overlay.json is invalid: ${pathProblems.join("; ")}.`],
    };
  }
  if (outgoing !== undefined) {
    const files = git(root, ["diff-tree", "--no-commit-id", "--name-only", "-r", outgoing])
      .split("\n")
      .filter(Boolean);
    const addedLines = git(root, ["show", "--format=", outgoing])
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
    const problems = outgoingProblems({ files, addedLines }, overlay);
    if (problems.length > 0) {
      return {
        state: "overlay",
        kit: null,
        findings: problems.map((reason) => ({
          path: "",
          code: "overlay-file-changed",
          severity: "error",
          reason,
        })),
        exitCode: 1,
        stream: "err",
        lines: [
          `Commit ${outgoing} must not go to the kit as it stands:`,
          ...problems.map((problem) => `- ${problem}`),
        ],
      };
    }
    return {
      state: "overlay",
      kit: null,
      findings: [],
      exitCode: 0,
      stream: "out",
      lines: [
        `Commit ${outgoing} touches kit files only and carries none of the copy's forbidden text. Cherry-pick it onto a branch of the kit: git switch -c core/<slug> ${remote}/main && git cherry-pick ${outgoing}`,
      ],
    };
  }

  const changed = [
    ...git(root, ["diff", "--name-only", tag]).split("\n"),
    ...git(root, ["ls-files", "--others", "--exclude-standard"]).split("\n"),
  ].filter(Boolean);
  const read = (path, side) => {
    if (side === "core") {
      try {
        return git(root, ["show", `${tag}:${path}`], { stdio: ["ignore", "pipe", "ignore"] });
      } catch {
        return undefined;
      }
    }
    const file = join(root, path);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  };
  const problems = overlayProblems([...new Set(changed)].sort(), overlay, read);
  const findings = problems.map(({ path, reason }) => ({
    path,
    code: "overlay-file-changed",
    severity: "error",
    reason,
  }));
  const lines = [];
  if (problems.length > 0) {
    lines.push(
      `This copy changes ${problems.length} kit file(s) against ${tag}. Make the change in the kit and take it with the next release, or add the file to kit-overlay.json if the copy owns it:`,
    );
    lines.push(...problems.map(({ path, reason }) => `- ${path}: ${reason}`));
  } else {
    lines.push(
      `The copy changes no kit file against ${tag}: ${overlay.paths.length} path(s) of its own, values in ${Object.keys(overlay.values).join(", ") || "no kit file"}.`,
    );
  }
  const fresh = snapshotFreshness(root);
  if (fresh.stale) {
    findings.push({
      path: SNAPSHOT_PATH,
      code: "snapshot-stale",
      severity: "error",
      reason: `it does not describe this tree (${fresh.differences} file(s) differ)`,
    });
    lines.push(staleText(fresh.differences));
  }
  const exitCode = findings.length > 0 ? 1 : 0;
  return {
    state: "overlay",
    kit: null,
    findings,
    exitCode,
    stream: exitCode === 0 ? "out" : "err",
    lines,
  };
}

function checkKit(root) {
  const fresh = snapshotFreshness(root);
  if (fresh.stale) {
    return {
      state: "kit",
      kit: null,
      findings: [
        {
          path: SNAPSHOT_PATH,
          code: "snapshot-stale",
          severity: "error",
          reason: `it does not describe this tree (${fresh.differences} file(s) differ)`,
        },
      ],
      exitCode: 1,
      stream: "err",
      lines: [staleText(fresh.differences)],
    };
  }
  return {
    state: "kit",
    kit: null,
    findings: [],
    exitCode: 0,
    stream: "out",
    lines: [
      `${PREFIX} this is the kit itself (no kit-app.json), and ${SNAPSHOT_PATH} describes this tree.`,
    ],
  };
}

function invalid(code, path, line) {
  return {
    state: "invalid",
    kit: null,
    findings: [{ path, code, severity: "error", reason: line.replace(`${PREFIX} `, "") }],
    exitCode: 1,
    stream: "err",
    lines: [line],
  };
}

/** Runs the check at `root`; returns the exit code. `argv` is the command line after the script name. */
export function runCheck({
  root,
  argv,
  write = console.log,
  warn = console.error,
  env = process.env,
}) {
  const args = argv.filter((arg, at) => !(arg === "--" && at === 0));
  let json = false;
  let outgoing;
  for (let at = 0; at < args.length; at += 1) {
    if (args[at] === "--json") json = true;
    else if (
      args[at] === "--outgoing" &&
      args[at + 1] !== undefined &&
      !args[at + 1].startsWith("--")
    ) {
      outgoing = args[at + 1];
      at += 1;
    } else {
      warn(
        `${PREFIX} unknown argument ${args[at]}. Options: --json, --outgoing <commit> (overlays only).`,
      );
      return 2;
    }
  }
  const mode = modeOf(root, env, (path) => lstatOrUndefined(join(root, path)) !== undefined);
  if (outgoing !== undefined && mode !== "overlay") {
    warn(`${PREFIX} --outgoing sends an overlay's fix to the kit, and this is not an overlay.`);
    return 2;
  }
  let result;
  if (mode === "conflict") {
    result = invalid(
      "manifests-conflict",
      "kit-app.json",
      `${PREFIX} kit-overlay.json and kit-app.json are both here. An overlay keeps kit-overlay.json; an app made from the kit keeps kit-app.json. Remove the one that does not describe this repository.`,
    );
  } else if (mode === "app-missing-manifest" || mode === "none") {
    result = invalid(
      "manifest-missing",
      "kit-app.json",
      `${PREFIX} kit-app.json is missing. This is a copy of the kit, so it needs one: run vp run kit:init with the app's identity, or restore kit-app.json from Git history. ${NOT_THE_KIT}`,
    );
  } else {
    try {
      result =
        mode === "app"
          ? checkApp(root)
          : mode === "overlay"
            ? checkOverlay(root, outgoing)
            : checkKit(root);
    } catch (error) {
      result = {
        state: "invalid",
        kit: null,
        findings: [],
        exitCode: 2,
        stream: "err",
        lines: [`${PREFIX} cannot check: ${error.message}`],
      };
    }
  }
  if (json) {
    const { state, kit, findings, exitCode } = result;
    write(
      JSON.stringify(
        {
          mode,
          state,
          kit,
          record: result.record ?? null,
          findings: findings.map(({ now, ...rest }) => rest),
          exitCode,
        },
        null,
        2,
      ),
    );
  } else {
    for (const line of result.lines) (result.stream === "out" ? write : warn)(line);
  }
  return result.exitCode;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(
    runCheck({
      root: fileURLToPath(new URL("../../", import.meta.url)),
      argv: process.argv.slice(2),
    }),
  );
}
