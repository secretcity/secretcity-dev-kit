// The snapshot: the kit's own description of every file it ships, kept in `tooling/kit/kit-files.json`
// so an app can tell which files are the kit's and what they must hold, offline.
//   vp run kit:files             write the snapshot (in the kit, or in an overlay of it)
//   vp run kit:files -- --check  fail when it does not describe this tree (also part of kit:upstream-check)
//
// The snapshot changes with the kit and is copied into every app; `copier update` replaces it with the
// next release's. An app never rewrites it. Design: docs/design/stay-upgradable.md, section 1.4.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { detectKitMode, KIT_VALUES } from "@secretcity/baseline-check/upgradability";
import { parse as parseYaml } from "yaml";
import { GENERATED_BLOCKS, GENERATED_LINES } from "./check-overlay.mjs";
import { IDENTITY_FILES } from "./kit-app.mjs";

export const SNAPSHOT_PATH = "tooling/kit/kit-files.json";
export const NOT_THE_KIT =
  "A folder is the kit only when service.yaml's repository equals the committed snapshot's kit.repository and, when GITHUB_REPOSITORY is set, that too; an overlay only when service.yaml's repository equals the snapshot's and GITHUB_REPOSITORY, when set, equals the repository kit-overlay.json declares; an app has its own repository.";
const SNAPSHOT_LIMIT_BYTES = 8 * 1024 * 1024;
const PATH_GRAMMAR = /^[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/;

/** Files whose text the checker compares by structure, so the snapshot keeps it. */
export const TEXT_FILES = [
  "apps/web/public/_headers",
  ...Object.keys(KIT_VALUES),
  ...Object.keys(GENERATED_BLOCKS),
  ...Object.keys(GENERATED_LINES),
  ...IDENTITY_FILES,
  "AGENTS.md",
];

/** True when the bytes are text: no NUL in the first 8000. */
const isText = (bytes) => !bytes.subarray(0, 8000).includes(0);

/** The digest of a file as the snapshot records it: text with newlines made `\n`, other files raw. */
export function digestOf(bytes) {
  if (!isText(bytes)) return createHash("sha256").update(bytes).digest("hex");
  const text = bytes.toString("utf8").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  return createHash("sha256").update(text).digest("hex");
}

// ---------------------------------------------------------------------------------------------
// Copier's `_exclude`, matched the way Copier matches it (gitignore-style patterns)

function globToRegExp(glob) {
  let source = "";
  for (let at = 0; at < glob.length; at += 1) {
    const character = glob[at];
    if (character === "*" && glob[at + 1] === "*") {
      if (glob[at + 2] === "/") {
        source += "(?:.*/)?";
        at += 2;
      } else {
        source += ".*";
        at += 1;
      }
    } else if (character === "*") source += "[^/]*";
    else if (character === "?") source += "[^/]";
    else if (character === "[") {
      const close = glob.indexOf("]", at + 1);
      if (close === -1) source += "\\[";
      else {
        source += `[${glob.slice(at + 1, close).replace("\\", "\\\\")}]`;
        at = close;
      }
    } else source += character.replace(/[.+^${}()|\\]/g, "\\$&");
  }
  return new RegExp(`^${source}$`);
}

/** A function that says whether a path (or one of its parent folders) matches any exclude pattern. */
export function makeExcluder(patterns) {
  const matchers = patterns.map((raw) => {
    const pattern = raw.replace(/\/$/, "");
    const anchored = pattern.includes("/");
    return globToRegExp(anchored ? pattern.replace(/^\//, "") : `**/${pattern}`);
  });
  return (path) => {
    const parts = path.split("/");
    for (let length = 1; length <= parts.length; length += 1) {
      const prefix = parts.slice(0, length).join("/");
      if (matchers.some((matcher) => matcher.test(prefix))) return true;
    }
    return false;
  };
}

/** Splits copier.yml's `_exclude` into plain patterns and the per-forge files it drops. */
export function readExcludes(copierText) {
  const entries = parseYaml(copierText)?._exclude ?? [];
  const plain = [];
  const forgeExcluded = {};
  for (const entry of entries) {
    const conditional = /^\{% if forge != '([a-z]+)' %\}(.+)\{% endif %\}$/.exec(entry);
    if (conditional) (forgeExcluded[conditional[1]] ??= []).push(conditional[2]);
    else plain.push(entry);
  }
  return { plain, forgeExcluded };
}

// ---------------------------------------------------------------------------------------------
// Whose repository this is

/** What the folder says about itself that deleting `kit-app.json` cannot change (see `isKitRepository`). */
export function readKitEvidence(root, env = process.env) {
  const read = (path) => {
    try {
      return readFileSync(join(root, path), "utf8");
    } catch {
      return undefined;
    }
  };
  const attempt = (action) => {
    try {
      return action();
    } catch {
      return undefined;
    }
  };
  return {
    overlayRepository: attempt(() => JSON.parse(read("kit-overlay.json") ?? "")?.repository),
    serviceRepository: attempt(() => parseYaml(read("service.yaml") ?? "")?.repository),
    snapshotRepository: attempt(() => JSON.parse(read(SNAPSHOT_PATH) ?? "")?.kit?.repository),
    githubRepository: env.GITHUB_REPOSITORY,
  };
}

/** The mode of the folder at `root`, by the one shared function. */
export function modeOf(root, env = process.env, exists = (path) => existsSync(join(root, path))) {
  return detectKitMode(exists, readKitEvidence(root, env));
}

// ---------------------------------------------------------------------------------------------
// Building and writing the snapshot

/** Every path Git would track (tracked, or untracked and not ignored) that exists on disk. */
export function listWorkingFiles(root) {
  const output = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return [...new Set(output.split("\0").filter(Boolean))].filter((path) => {
    try {
      lstatSync(join(root, path));
      return true;
    } catch {
      return false;
    }
  });
}

function httpsAddress(forge, repository) {
  return `https://${forge === "gitlab" ? "gitlab.com" : "github.com"}/${repository}.git`;
}

/** The snapshot of the tree at `root`. `listFiles` is injectable for tests. */
export function buildSnapshot(root, listFiles = listWorkingFiles) {
  const copier = readFileSync(join(root, "copier.yml"), "utf8");
  const service = parseYaml(readFileSync(join(root, "service.yaml"), "utf8"));
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const { plain, forgeExcluded } = readExcludes(copier);
  const excluded = makeExcluder(plain);
  const all = listFiles(root);

  const bad = all.filter((path) => !PATH_GRAMMAR.test(path) && path !== SNAPSHOT_PATH);
  if (bad.length > 0) {
    throw new Error(
      `kit:files: refused. A file name is outside the path grammar (letters, digits and . _ @ + - /): ${JSON.stringify(bad[0])}. Rename it first.`,
    );
  }

  const files = {};
  for (const path of [...all].sort()) {
    if (path === SNAPSHOT_PATH || path === ".copier-answers.yml.jinja" || excluded(path)) continue;
    const absolute = join(root, path);
    const stat = lstatSync(absolute);
    if (stat.isSymbolicLink()) {
      files[path] = { link: readlinkSync(absolute) };
    } else if (stat.isFile()) {
      const bytes = readFileSync(absolute);
      const entry = { sha256: digestOf(bytes) };
      if (TEXT_FILES.includes(path)) entry.text = bytes.toString("utf8");
      files[path] = entry;
    }
  }

  // Copier anchors a host-specific path with a leading slash. The manifest uses repository-relative paths.
  const forgeFiles = {};
  for (const [forge, patterns] of Object.entries(forgeExcluded)) {
    forgeFiles[forge] = patterns.map((pattern) => {
      const path = pattern.startsWith("/") ? pattern.slice(1) : pattern;
      return Object.keys(files).some((file) => file.startsWith(path + "/")) ? path + "/" : path;
    });
  }
  return {
    schemaVersion: 1,
    kit: {
      repository: httpsAddress(service?.forge, service?.repository),
      version: pkg.version,
    },
    forgeFiles,
    files,
  };
}

/** The snapshot as written: one entry per line, paths sorted, two-space indentation, a final newline. */
export function renderSnapshot(snapshot) {
  const lines = ["{", `  "schemaVersion": ${snapshot.schemaVersion},`];
  lines.push(`  "kit": ${JSON.stringify(snapshot.kit)},`);
  lines.push(`  "forgeFiles": ${JSON.stringify(snapshot.forgeFiles)},`);
  const paths = Object.keys(snapshot.files).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  lines.push('  "files": {');
  paths.forEach((path, at) => {
    const comma = at < paths.length - 1 ? "," : "";
    lines.push(`    ${JSON.stringify(path)}: ${JSON.stringify(snapshot.files[path])}${comma}`);
  });
  lines.push("  }", "}");
  return `${lines.join("\n")}\n`;
}

/** Reads the snapshot of the tree at `root`: `{ ok: true, snapshot }` or `{ ok: false, why }`. */
export function readSnapshot(root) {
  const path = join(root, SNAPSHOT_PATH);
  try {
    const size = lstatSync(path).size;
    if (size > SNAPSHOT_LIMIT_BYTES) return { ok: false, why: "it is larger than 8 MiB" };
    const snapshot = JSON.parse(readFileSync(path, "utf8"));
    if (
      snapshot?.schemaVersion !== 1 ||
      typeof snapshot.kit?.repository !== "string" ||
      typeof snapshot.kit?.version !== "string" ||
      snapshot.files === null ||
      typeof snapshot.files !== "object"
    ) {
      return { ok: false, why: "it is not a snapshot this checker knows" };
    }
    snapshot.forgeFiles ??= {};
    return { ok: true, snapshot };
  } catch (error) {
    return { ok: false, why: error.code === "ENOENT" ? "no such file" : "it could not be parsed" };
  }
}

/** The number of files whose entry differs between two snapshots (added, removed or changed). */
export function countDifferences(expected, actual) {
  const paths = new Set([...Object.keys(expected.files), ...Object.keys(actual?.files ?? {})]);
  let differing = 0;
  for (const path of paths) {
    if (JSON.stringify(expected.files[path]) !== JSON.stringify(actual?.files?.[path]))
      differing += 1;
  }
  const meta =
    JSON.stringify(expected.kit) !== JSON.stringify(actual?.kit) ||
    JSON.stringify(expected.forgeFiles) !== JSON.stringify(actual?.forgeFiles);
  return differing + (differing === 0 && meta ? 1 : 0);
}

/** `{ stale: boolean, differences: number }` for the tree at `root`. */
export function snapshotFreshness(root, listFiles = listWorkingFiles) {
  const expected = buildSnapshot(root, listFiles);
  const found = readSnapshot(root);
  if (!found.ok) return { stale: true, differences: Object.keys(expected.files).length || 1 };
  // Compare as written, so formatting alone cannot make it stale or hide a difference.
  const stale = renderSnapshot(expected) !== readFileSync(join(root, SNAPSHOT_PATH), "utf8");
  return { stale, differences: stale ? countDifferences(expected, found.snapshot) || 1 : 0 };
}

export const staleText = (differences) =>
  `kit:upstream-check: ${SNAPSHOT_PATH} does not describe this tree (${differences} file(s) differ). Run vp run kit:files and commit the result.`;

// ---------------------------------------------------------------------------------------------
// vp run kit:files

/** Runs `kit:files`; returns the exit code. Output goes through `write` (stdout) and `warn` (stderr). */
export function runKitFiles({
  root,
  argv,
  write = console.log,
  warn = console.error,
  env = process.env,
}) {
  const args = argv[0] === "--" ? argv.slice(1) : argv;
  const unknown = args.find((arg) => arg !== "--check");
  if (unknown !== undefined) {
    warn(`kit:files: unknown argument ${unknown}. Options: --check.`);
    return 2;
  }
  const mode = modeOf(root, env);
  if (mode !== "kit" && mode !== "overlay") {
    warn(
      `kit:files: refused. The snapshot describes the kit an app was copied from; in an app, rewriting it would bless the app's own edits. It changes only with copier update.${mode === "app-missing-manifest" ? ` ${NOT_THE_KIT}` : ""}`,
    );
    return 2;
  }
  let expected;
  try {
    expected = buildSnapshot(root);
  } catch (error) {
    warn(error.message);
    return 2;
  }
  if (args.includes("--check")) {
    const { stale, differences } = snapshotFreshness(root);
    if (stale) {
      warn(staleText(differences).replace("kit:upstream-check:", "kit:files:"));
      return 1;
    }
    write("kit:files: tooling/kit/kit-files.json describes this tree.");
    return 0;
  }
  mkdirSync(dirname(join(root, SNAPSHOT_PATH)), { recursive: true });
  writeFileSync(join(root, SNAPSHOT_PATH), renderSnapshot(expected));
  write(`kit:files: wrote ${SNAPSHOT_PATH} (${Object.keys(expected.files).length} files).`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exit(
    runKitFiles({
      root: fileURLToPath(new URL("../../", import.meta.url)),
      argv: process.argv.slice(2),
    }),
  );
}
