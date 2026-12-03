// Small pieces of the 1.x to 2.0 migration that read text: line ranges, the stubs it writes for the app's own
// routes and navigation, and the conversion of navigation entries. Zero dependencies: the kit's clone has no
// node_modules when Copier runs the migration.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";

export function walkOther(app, folder) {
  const found = [];
  const start = join(app, folder);
  if (!existsSync(start)) return found;
  for (const entry of readdirSync(start, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.isSymbolicLink()) continue;
    const relative = posix.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...walkOther(app, relative));
    else if (!/\.(ts|tsx|mts)$/.test(entry.name)) found.push(relative);
  }
  return found;
}

export function readBytes(path) {
  try {
    return readFileSync(path);
  } catch {
    return undefined;
  }
}

function unifiedZero(releaseText, currentText) {
  const folder = mkdtempSync(join(tmpdir(), "kit-migrate-"));
  try {
    writeFileSync(join(folder, "release"), releaseText);
    writeFileSync(join(folder, "yours"), currentText);
    try {
      execFileSync("git", ["diff", "--no-index", "--no-color", "--unified=0", "release", "yours"], {
        cwd: folder,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      return "";
    } catch (error) {
      return error.stdout ?? "";
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The line ranges of `currentText` that differ from `releaseText`, as "lines 4-9, 22": never the text itself. */
export function changedRanges(releaseText, currentText) {
  const out = unifiedZero(releaseText, currentText);
  const ranges = [...out.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)].map((match) => {
    const start = Number(match[1]);
    const count = match[2] === undefined ? 1 : Number(match[2]);
    return count <= 1 ? `${start}` : `${start}-${start + count - 1}`;
  });
  return ranges.length > 0 ? `lines ${ranges.slice(0, 12).join(", ")}` : "whitespace only";
}

/** The lines `currentText` adds to `releaseText`. They go into the app's own stub, never to the terminal. */
export function addedLines(releaseText, currentText) {
  return unifiedZero(releaseText, currentText)
    .split("\n")
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
    .map((line) => line.slice(1));
}

const commented = (lines) => lines.map((line) => `//   ${line}`.trimEnd());

export function renderRoutesStub(added) {
  return [
    "// Your 1.x Worker routes, for you to move here. In 1.x they were `if (url.pathname === ...)` blocks in",
    "// apps/web/worker/entry.ts. In 2.0 each is a handler the kit's Worker calls, in order, after the person has",
    "// signed in and has a role. A handler returns a Response to answer, or `undefined` to pass the request on.",
    "// The kit lists `migratedRoutes` in `appRoutes` (./routes.ts). Your whole 1.x entry.ts is kept at",
    "// docs/app/migration-2-0/worker-entry.ts.1x.txt.",
    "//",
    "// The context is `{ request, url, env, deploymentKey, user, tools }`. `env` holds the Worker's bindings",
    '// (type one of your own as `Env` from "../types.ts"); `user` is the person (1.x called it `appUser.value`).',
    "//",
    "// The lines you added to entry.ts in 1.x:",
    ...commented(added),
    'import type { AppRouteHandler } from "./routes.ts";',
    "",
    "/** A worked example, the shape a 1.x `GET /api/chores` block takes. Copy it, rename it, add it to `migratedRoutes`. */",
    "export const exampleRoute: AppRouteHandler = async ({ request, url, env, deploymentKey }) => {",
    '  if (url.pathname !== "/api/example" || request.method !== "GET") return undefined;',
    '  if (!env.DB) return Response.json({ error: "database-not-configured" }, { status: 503 });',
    "  // Scope every D1 query by the deployment key.",
    "  const rows = await env.DB.prepare(\"SELECT 1 AS one WHERE ? <> ''\").bind(deploymentKey).all();",
    '  return Response.json({ rows: rows.results }, { headers: { "cache-control": "no-store" } });',
    "};",
    "",
    "export const migratedRoutes: readonly AppRouteHandler[] = [];",
    "",
  ].join("\n");
}

export function renderNavigationStub(added) {
  return [
    "// Your 1.x navigation entries, for you to move here. The update lists `migratedNavigation` in",
    "// `appNavigation` (./navigation.ts). Your whole 1.x apps/web/src/lib/navigation.ts is kept at",
    "// docs/app/migration-2-0/src-lib-navigation.ts.1x.txt.",
    "//",
    "// The lines you added in 1.x:",
    ...commented(added),
    'import type { PrimaryNavGroup } from "@secretcity/ui";',
    "",
    "export const migratedNavigation: readonly PrimaryNavGroup[] = [];",
    "",
  ].join("\n");
}

/** Index of the bracket that closes the one at `open`, skipping strings and comments; -1 if none. */
function closing(text, open) {
  const pairs = { "[": "]", "{": "}", "(": ")" };
  const stack = [];
  for (let i = open; i < text.length; i += 1) {
    const char = text[i];
    if (char === '"' || char === "'" || char === "`") {
      for (i += 1; i < text.length && text[i] !== char; i += 1) if (text[i] === "\\") i += 1;
    } else if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
    } else if (char === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i + 2);
      if (i === -1) return -1;
      i += 1;
    } else if (pairs[char]) stack.push(pairs[char]);
    else if (char === "]" || char === "}" || char === ")") {
      if (stack.pop() !== char) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/** The top-level `{...}` entries of an array body, with their offsets. */
function entriesOf(body) {
  const found = [];
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] === "{") {
      const end = closing(body, i);
      if (end === -1) return undefined;
      found.push({ start: i, end: end + 1, text: body.slice(i, end + 1) });
      i = end;
    }
  }
  return found;
}

function arrayOf(text, name) {
  const match = new RegExp(`export const ${name}\\b[^=]*=\\s*\\[`).exec(text);
  if (!match) return undefined;
  const open = match.index + match[0].length - 1;
  const end = closing(text, open);
  if (end === -1) return undefined;
  return { open, end, body: text.slice(open + 1, end) };
}

const withoutImports = (text) => text.replace(/^import[\s\S]*?;\s*$/gm, "");
const tidy = (text) =>
  text
    .replace(/\s+/g, "")
    .replace(/,{2,}/g, ",")
    .replace(/\[,/g, "[")
    .replace(/,(?=[)\]}])/g, "");

/**
 * Finds the groups and items the app added to `primaryNavigation`. Returns `{ stub, count }` when taking them out
 * leaves exactly the release's file, so converting them loses nothing; `undefined` when it cannot be sure.
 */
export function convertNavigation(appText, releaseText) {
  const app = arrayOf(appText, "primaryNavigation");
  const rel = arrayOf(releaseText, "primaryNavigation");
  if (!app || !rel) return undefined;
  const appGroups = entriesOf(app.body);
  const relGroups = entriesOf(rel.body);
  if (!appGroups || !relGroups) return undefined;
  const label = (group) => /\blabel:\s*(["'])(.*?)\1/.exec(group)?.[2];
  const itemsOf = (group) => {
    const at = /\bitems:\s*\[/.exec(group);
    if (!at) return undefined;
    const open = at.index + at[0].length - 1;
    const end = closing(group, open);
    if (end === -1) return undefined;
    const entries = entriesOf(group.slice(open + 1, end));
    return entries ? { open, entries } : undefined;
  };
  const released = new Map();
  for (const group of relGroups) {
    const key = label(group.text);
    if (key === undefined) return undefined;
    released.set(key, group.text);
  }
  const added = [];
  const kept = [];
  for (const group of appGroups) {
    const key = label(group.text);
    if (key === undefined) return undefined;
    const original = released.get(key);
    if (original === undefined) {
      added.push(group.text);
      continue;
    }
    if (tidy(group.text) === tidy(original)) {
      kept.push(group.text);
      continue;
    }
    const items = itemsOf(group.text);
    const originalItems = itemsOf(original);
    if (!items || !originalItems) return undefined;
    const known = new Set(originalItems.entries.map((item) => tidy(item.text)));
    const extra = items.entries.filter((item) => !known.has(tidy(item.text)));
    if (extra.length === 0) return undefined;
    let residual = group.text;
    for (const item of [...extra].reverse()) {
      const offset = items.open + 1;
      residual = residual.slice(0, offset + item.start) + residual.slice(offset + item.end);
    }
    if (tidy(residual) !== tidy(original)) return undefined;
    kept.push(residual);
    added.push(
      `{ label: ${JSON.stringify(key)}, items: [${extra.map((item) => item.text).join(", ")}] }`,
    );
  }
  if (added.length === 0) return undefined;
  // What is left of the array must be the release's array, and the rest of the file must be the release's too.
  if (tidy(kept.join(",")) !== tidy(relGroups.map((group) => group.text).join(",")))
    return undefined;
  const outside = (text, parts) => text.slice(0, parts.open) + text.slice(parts.end + 1);
  if (
    tidy(withoutImports(outside(appText, app))) !== tidy(withoutImports(outside(releaseText, rel)))
  ) {
    return undefined;
  }
  // Icons: every identifier the entries use must be one the app imported from Phosphor.
  const icons = [
    ...new Set(added.flatMap((text) => [...text.matchAll(/\bicon:\s*(\w+)/g)].map((m) => m[1]))),
  ].sort();
  const imported = new Set(
    [...appText.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@phosphor-icons\/react"/g)].flatMap((m) =>
      m[1]
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean),
    ),
  );
  if (icons.some((icon) => !imported.has(icon))) return undefined;
  const imports = [
    icons.length > 0 ? `import { ${icons.join(", ")} } from "@phosphor-icons/react";` : "",
    'import type { PrimaryNavGroup } from "@secretcity/ui";',
  ].filter(Boolean);
  const stub = [
    "// Your 1.x navigation entries, moved here by the kit's migration. The update lists `migratedNavigation` in",
    "// `appNavigation` (./navigation.ts), so the rail shows them above Administration. Edit them here.",
    ...imports,
    "",
    "export const migratedNavigation: readonly PrimaryNavGroup[] = [",
    ...added.map((text) => `  ${text},`),
    "];",
    "",
  ].join("\n");
  return { stub, count: added.length };
}
