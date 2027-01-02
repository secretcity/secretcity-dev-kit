import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { TemplateFiles } from "./build-app.ts";

/** Where the synced copy of the template app lives (`vp run create-app:sync-template` writes it). */
const TEMPLATE_APP_FOLDER = new URL("../template/app/", import.meta.url);

/** The Worker sources of a headless service; hand-written, unlike the synced app copy. */
const TEMPLATE_SERVICE_FOLDER = new URL("../template/service/", import.meta.url);

const localEntries = new Set([
  ".git",
  ".alchemy",
  ".cloudflare",
  ".wrangler",
  ".factory",
  ".tanstack",
  ".vite",
  ".vite-hooks",
  ".ds_store",
  ".envrc",
  ".npmrc",
  ".netrc",
  ".idea",
  ".ok",
  ".pi",
  ".opencode",
  ".mcp.json",
  "opencode.json",
  "claude.local.md",
  "node_modules",
  "dist",
  "dist-ssr",
  "logs",
]);

/** Use the same exclusions during sync and when consuming an older template. */
export function isLocalTemplateEntry(name: string, prefix = ""): boolean {
  const parent = prefix.slice(prefix.lastIndexOf("/") + 1).toLowerCase();
  if (parent === ".vscode") return name !== "extensions.json";
  if (parent === ".claude" && /^(?:worktrees|settings\.local\.json)$/i.test(name)) return true;
  if (name === ".env.example" || name === ".dev.vars.example") return false;
  const lower = name.toLowerCase();
  return (
    localEntries.has(lower) ||
    /^\.(?:env|dev\.vars)(?:\.|$)/.test(lower) ||
    /^(?:(?:npm|pnpm|lerna|yarn)-debug|yarn-error)\.log/.test(lower) ||
    /\.(?:suo|ntvs.*|njsproj|sln|sw.)$/.test(lower) ||
    lower.endsWith(".local") ||
    lower.endsWith(".log")
  );
}

/** Report stale entries by name without opening their contents or descending into them. */
export function listTemplateFiles(folder: string, onLocal?: (path: string) => void): string[] {
  const found: string[] = [];
  function visit(prefix: string) {
    for (const entry of readdirSync(join(folder, prefix), { withFileTypes: true })) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (isLocalTemplateEntry(entry.name, prefix)) onLocal?.(path);
      else if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) found.push(path);
    }
  }
  visit("");
  return found.sort();
}

function readFolder(url: URL): TemplateFiles {
  const folder = fileURLToPath(url);
  return new Map(listTemplateFiles(folder).map((file) => [file, readFileSync(join(folder, file))]));
}

/** Reads the template app copy that ships inside this package. */
export function readTemplateFiles(): TemplateFiles {
  return readFolder(TEMPLATE_APP_FOLDER);
}

/** Reads the service Worker sources that ship inside this package. */
export function readServiceTemplateFiles(): TemplateFiles {
  return readFolder(TEMPLATE_SERVICE_FOLDER);
}
