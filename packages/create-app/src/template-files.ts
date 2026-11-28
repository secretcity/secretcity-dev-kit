import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TemplateFiles } from "./build-app.ts";

/** Where the synced copy of the template app lives (`vp run create-app:sync-template` writes it). */
const TEMPLATE_APP_FOLDER = new URL("../template/app/", import.meta.url);

/** The Worker sources of a headless service; hand-written, unlike the synced app copy. */
const TEMPLATE_SERVICE_FOLDER = new URL("../template/service/", import.meta.url);

function listFiles(folder: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      found.push(...listFiles(join(folder, entry.name)).map((file) => `${entry.name}/${file}`));
    } else if (entry.isFile()) {
      found.push(entry.name);
    }
  }
  return found.sort();
}

function readFolder(url: URL): TemplateFiles {
  const folder = url.pathname;
  return new Map(listFiles(folder).map((file) => [file, readFileSync(join(folder, file))]));
}

/** Reads the template app copy that ships inside this package. */
export function readTemplateFiles(): TemplateFiles {
  return readFolder(TEMPLATE_APP_FOLDER);
}

/** Reads the service Worker sources that ship inside this package. */
export function readServiceTemplateFiles(): TemplateFiles {
  return readFolder(TEMPLATE_SERVICE_FOLDER);
}
