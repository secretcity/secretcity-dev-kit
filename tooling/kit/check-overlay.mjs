// The overlay's rules, for a copy of the kit that carries its own files on top of a kit release
// (docs/overlay.md). The check fails when the copy has changed a kit file instead of adding its own,
// so every kit change is made in the kit and every copy can take the next release without conflicts.
//   vp run kit:overlay-check                     check the working tree against the kit release
//   vp run kit:overlay-check -- --outgoing <rev> check one commit is safe to send to the kit
//
// The command is an alias of vp run kit:upstream-check: both run tooling/kit/check-upstream.mjs, which
// imports the functions below. Running this file directly does the same.
//
// The copy lists what it owns in kit-overlay.json at the repository root. Without that file this
// is the kit itself, and the check passes with nothing to do.
//
//   {
//     "repository": "acme/kit-overlay",                      the overlay's own repository
//     "core": { "remote": "upstream", "tag": "v1.1.0" },     the kit release the copy is built on
//     "paths": ["packages/ui/themes/acme/", "AGENTS.overlay.md"],   files and folders it owns
//     "values": { "service.yaml": ["brand.theme", "forge"] },       kit files where it may set keys
//     "forbidden": ["git.example.internal", "@example.com"]        text that must never reach the kit
//   }
import { fileURLToPath } from "node:url";
import { checkPathEntry, coveredBy, RELEASE_TAG } from "@secretcity/baseline-check/upgradability";
import { parseDocument } from "yaml";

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
  // Only the folder the sync writes (template/app, whose every file `create-app:check-template` holds);
  // template/service is the kit's, held by hash.
  "packages/create-app/template/app/",
  // The kit's description of its own files: rewritten by `vp run kit:files`, which ready holds current.
  "tooling/kit/kit-files.json",
];

/** Files where only a generated block may differ: the block is cut out before comparing. */
export const GENERATED_BLOCKS = {
  "docs/design-system.md": ["<!-- tokens:begin", "<!-- tokens:end -->"],
  // The index of the copy's own docs and skills (`vp run agents:generate`, held by `agents:check`).
  "AGENTS.md": ["<!-- agents-index:begin", "<!-- agents-index:end -->"],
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
/** True when the path is one of the entries, or inside one that is a folder (ends in `/`). */
const ownedBy = (path, entries) => entries.some((entry) => coveredBy(path, entry));

/**
 * The problems with an overlay's `paths`: the same limits as an app's (the places the kit ships as
 * ownable, never a reserved route or migration, never `kit-app.json`, `kit-overlay.json` or the
 * snapshot), plus the two notes an overlay adds at its root. `kitFiles` are the kit release's files.
 */
export function overlayPathProblems(paths, kitFiles = []) {
  const problems = [];
  for (const path of paths) {
    if (path.startsWith("/") || path.includes("..")) problems.push(`path ${path} must be relative`);
    else problems.push(...checkPathEntry(path, kitFiles, { overlay: true }));
  }
  return problems;
}

/** Validates kit-overlay.json and returns it with defaults. Throws on a malformed manifest. */
export function parseOverlay(text, { kitFiles = [] } = {}) {
  const overlay = JSON.parse(text);
  const problems = [];
  if (typeof overlay?.core?.tag !== "string" || !RELEASE_TAG.test(overlay.core.tag)) {
    problems.push(
      "core.tag must be the kit release tag the copy is built on, such as v1.2.0 (never HEAD or a branch)",
    );
  }
  if (
    typeof overlay?.repository !== "string" ||
    !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(overlay.repository)
  ) {
    problems.push(
      'repository must be the overlay\'s own repository as owner/name, such as "acme/kit-overlay"',
    );
  }
  if (!Array.isArray(overlay?.paths) || !overlay.paths.every((path) => typeof path === "string")) {
    problems.push("paths must be a list of the files and folders the copy owns");
  } else {
    problems.push(...overlayPathProblems(overlay.paths, kitFiles));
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
    repository: overlay.repository,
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
    if (ownedBy(path, overlay.paths) || path === "kit-overlay.json") continue;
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
    if (ownedBy(path, overlay.paths) || path === "kit-overlay.json") {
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

if (import.meta.main) {
  // The upstream checker imports these rules. Let this module finish evaluating
  // before it runs, or the two modules wait for each other.
  process.exitCode = 2;
  void import("./check-upstream.mjs")
    .then(({ runCheck }) => {
      process.exitCode = runCheck({
        root: fileURLToPath(new URL("../../", import.meta.url)),
        argv: process.argv.slice(2),
      });
    })
    .catch(() => {
      console.error("Could not run the kit overlay check.");
    });
}
