// The overlay check, for a copy of the kit that carries its own files on top of a kit release
// (docs/overlay.md). It fails when the copy has changed a kit file instead of adding its own, so
// every kit change is made in the kit and every copy can take the next release without conflicts.
//   vp run kit:overlay-check                     check the working tree against the kit release
//   vp run kit:overlay-check -- --outgoing <rev> check one commit is safe to send to the kit
//
// The copy lists what it owns in kit-overlay.json at the repository root. Without that file this
// is the kit itself, and the check passes with nothing to do.
//
//   {
//     "core": { "remote": "upstream", "tag": "v1.1.0" },     the kit release the copy is built on
//     "paths": ["packages/ui/themes/acme/", "AGENTS.overlay.md"],   files and folders it owns
//     "values": { "service.yaml": ["brand.theme", "forge"] },       kit files where it may set keys
//     "forbidden": ["git.example.internal", "@example.com"]        text that must never reach the kit
//   }
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";

const root = new URL("../../", import.meta.url);
const manifestPath = new URL("kit-overlay.json", root);

/**
 * Files the generators write from the theme, the brand and the frame settings. A copy with its own
 * theme or values regenerates them, so they differ from the kit's; `vp run ready` holds each to
 * its source (tokens:check, brand:check, frame:check, create-app:check-template).
 */
export const GENERATED = [
  "packages/ui/src/tokens.css",
  "packages/ui/src/tailwind-theme.css",
  "packages/ui/src/color-tokens.ts",
  "packages/ui/src/theme-extension.css",
  "apps/web/src/brand.ts",
  "apps/web/src/frame-settings.ts",
  "apps/web/src/assistant-setting.ts",
  "apps/web/public/_headers",
  "apps/web/public/brand/",
  "apps/web/public/favicon",
  "apps/web/public/icon-",
  "apps/web/public/apple-touch-icon.png",
  "apps/web/public/site.webmanifest",
  "packages/create-app/template/",
];

/** Files where only a generated block may differ: the block is cut out before comparing. */
export const GENERATED_BLOCKS = {
  "docs/design-system.md": ["<!-- tokens:begin", "<!-- tokens:end -->"],
};

/** Files where only the lines brand:generate writes may differ: those lines are blanked first. */
export const GENERATED_LINES = {
  "apps/web/index.html": [
    /<title>[^<]*<\/title>/,
    /<meta\s+name="description"\s+content="[^"]*, built on Cloudflare Workers\."/,
  ],
};

/** A document with every generated line pattern blanked. */
export function withoutLines(text, patterns) {
  return patterns.reduce((current, pattern) => current.replace(pattern, ""), text);
}

const startsWithAny = (path, prefixes) => prefixes.some((prefix) => path.startsWith(prefix));

/** Validates kit-overlay.json and returns it with defaults. Throws on a malformed manifest. */
export function parseOverlay(text) {
  const overlay = JSON.parse(text);
  const problems = [];
  if (typeof overlay?.core?.tag !== "string" || overlay.core.tag === "") {
    problems.push("core.tag must name the kit release tag the copy is built on");
  }
  if (!Array.isArray(overlay?.paths) || !overlay.paths.every((path) => typeof path === "string")) {
    problems.push("paths must be a list of the files and folders the copy owns");
  }
  for (const path of overlay?.paths ?? []) {
    if (path.startsWith("/") || path.includes("..")) problems.push(`path ${path} must be relative`);
  }
  const values = overlay?.values ?? {};
  if (typeof values !== "object" || Array.isArray(values)) {
    problems.push("values must map a kit file to the keys the copy sets in it");
  }
  const forbidden = overlay?.forbidden ?? [];
  if (!Array.isArray(forbidden) || !forbidden.every((entry) => typeof entry === "string")) {
    problems.push("forbidden must be a list of text");
  }
  if (problems.length > 0) throw new Error(`kit-overlay.json: ${problems.join("; ")}.`);
  return {
    core: { remote: overlay.core.remote ?? "upstream", tag: overlay.core.tag },
    paths: overlay.paths,
    values,
    forbidden,
  };
}

/** Deletes a dotted key (`brand.theme`) from a plain object, in place. */
function deleteKey(object, dotted) {
  const parts = dotted.split(".");
  let node = object;
  for (const part of parts.slice(0, -1)) {
    if (node === null || typeof node !== "object") return;
    node = node[part];
  }
  if (node !== null && typeof node === "object") delete node[parts.at(-1)];
}

const stable = (value) =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );

/**
 * True when two versions of a YAML file differ only in the allowed keys (and in comments). The
 * keys may be added, changed or removed.
 */
export function differsOnlyIn(before, after, keys) {
  const parse = (text) => parseDocument(text ?? "", { uniqueKeys: true }).toJS() ?? {};
  const [a, b] = [parse(before), parse(after)];
  for (const key of keys) {
    deleteKey(a, key);
    deleteKey(b, key);
  }
  return stable(a) === stable(b);
}

/** Cuts a generated block out of a document, so only the hand-written part is compared. */
export function withoutBlock(text, [begin, end]) {
  const start = text.indexOf(begin);
  const stop = text.indexOf(end);
  if (start === -1 || stop === -1 || stop < start) return text;
  return text.slice(0, start) + text.slice(stop);
}

/**
 * Sorts the files a copy changed against the kit release. `read(path, side)` returns a file's text
 * at the release (`"core"`) or in the copy (`"copy"`), or `undefined` when it does not exist there.
 * Returns the kit files the copy changed, each with the reason it is not allowed.
 */
export function overlayProblems(changed, overlay, read) {
  const problems = [];
  for (const path of changed) {
    if (startsWithAny(path, overlay.paths) || path === "kit-overlay.json") continue;
    if (startsWithAny(path, GENERATED)) continue;
    if (Object.hasOwn(GENERATED_BLOCKS, path)) {
      const block = GENERATED_BLOCKS[path];
      if (
        withoutBlock(read(path, "core") ?? "", block) ===
        withoutBlock(read(path, "copy") ?? "", block)
      ) {
        continue;
      }
      problems.push({ path, reason: "changed outside its generated block" });
      continue;
    }
    if (Object.hasOwn(GENERATED_LINES, path)) {
      const lines = GENERATED_LINES[path];
      if (
        withoutLines(read(path, "core") ?? "", lines) ===
        withoutLines(read(path, "copy") ?? "", lines)
      ) {
        continue;
      }
      problems.push({ path, reason: "changed beyond the lines brand:generate writes" });
      continue;
    }
    if (Object.hasOwn(overlay.values, path)) {
      if (differsOnlyIn(read(path, "core"), read(path, "copy"), overlay.values[path])) continue;
      problems.push({
        path,
        reason: `changed beyond the keys the copy may set (${overlay.values[path].join(", ")})`,
      });
      continue;
    }
    const core = read(path, "core");
    problems.push({
      path,
      reason: core === undefined ? "added outside the copy's paths" : "a kit file, changed",
    });
  }
  return problems;
}

/**
 * Why one commit must not go to the kit, or an empty list: it touches the copy's own files, or
 * its added lines carry text the copy marks forbidden.
 */
export function outgoingProblems({ files, addedLines }, overlay) {
  const problems = [];
  for (const path of files) {
    if (startsWithAny(path, overlay.paths) || path === "kit-overlay.json") {
      problems.push(`${path} belongs to the copy, not the kit`);
    } else if (Object.hasOwn(overlay.values, path)) {
      problems.push(`${path} holds the copy's own values; send the kit's change by hand`);
    }
  }
  for (const text of overlay.forbidden) {
    const hit = addedLines.find((line) => line.toLowerCase().includes(text.toLowerCase()));
    if (hit) problems.push(`an added line carries "${text}": ${hit.trim().slice(0, 120)}`);
  }
  return problems;
}

function git(args) {
  return execFileSync("git", args, { cwd: fileURLToPath(root), encoding: "utf8" });
}

function readAt(revision, path) {
  try {
    return git(["show", `${revision}:${path}`]);
  } catch {
    return undefined;
  }
}

function run() {
  if (!existsSync(manifestPath)) {
    console.log("No kit-overlay.json: this is the kit itself, so there is no overlay to check.");
    return;
  }
  const overlay = parseOverlay(readFileSync(manifestPath, "utf8"));
  const { tag, remote } = overlay.core;
  try {
    git(["rev-parse", "--verify", "--quiet", `${tag}^{commit}`]);
  } catch {
    console.error(
      `The kit release ${tag} is not in this clone. Run \`git fetch ${remote} --tags\`, then run this again.`,
    );
    process.exit(1);
  }

  const argv = process.argv.slice(2).filter((arg) => arg !== "--");
  const outgoing = argv.indexOf("--outgoing");
  if (outgoing !== -1) {
    const revision = argv[outgoing + 1];
    if (!revision) {
      console.error("--outgoing needs a commit, such as HEAD or a1b2c3d.");
      process.exit(1);
    }
    const files = git(["diff-tree", "--no-commit-id", "--name-only", "-r", revision])
      .split("\n")
      .filter(Boolean);
    const addedLines = git(["show", "--format=", revision])
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
    const problems = outgoingProblems({ files, addedLines }, overlay);
    if (problems.length > 0) {
      console.error(`Commit ${revision} must not go to the kit as it stands:`);
      for (const problem of problems) console.error(`- ${problem}`);
      process.exit(1);
    }
    console.log(
      `Commit ${revision} touches kit files only and carries none of the copy's forbidden text. Cherry-pick it onto a branch of the kit: git switch -c core/<slug> ${remote}/main && git cherry-pick ${revision}`,
    );
    return;
  }

  // Committed and uncommitted changes against the release, and files not yet tracked.
  const changed = [
    ...git(["diff", "--name-only", tag]).split("\n"),
    ...git(["ls-files", "--others", "--exclude-standard"]).split("\n"),
  ].filter(Boolean);
  const read = (path, side) => {
    if (side === "core") return readAt(tag, path);
    const file = new URL(path, root);
    return existsSync(file) ? readFileSync(file, "utf8") : undefined;
  };
  const problems = overlayProblems([...new Set(changed)].sort(), overlay, read);
  if (problems.length > 0) {
    console.error(
      `This copy changes ${problems.length} kit file(s) against ${tag}. Make the change in the kit and take it with the next release, or add the file to kit-overlay.json if the copy owns it:`,
    );
    for (const { path, reason } of problems) console.error(`- ${path}: ${reason}`);
    process.exit(1);
  }
  console.log(
    `The copy changes no kit file against ${tag}: ${overlay.paths.length} path(s) of its own, values in ${Object.keys(overlay.values).join(", ") || "no kit file"}.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
