import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildApp } from "./build-app.ts";
import { resolveIdentity, type CreateAppOptions } from "./options.ts";
import { readServiceTemplateFiles, readTemplateFiles } from "./template-files.ts";

/**
 * Bingo writes text only, so the app's fonts and icons are copied here after it finishes. Returns
 * the relative paths written.
 */
export function writeBinaryAssets(directory: string, options: CreateAppOptions): string[] {
  const { binary } = buildApp(
    resolveIdentity(options),
    readTemplateFiles(),
    readServiceTemplateFiles(),
  );
  const written: string[] = [];
  for (const [path, bytes] of binary) {
    const target = join(directory, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    written.push(path);
  }
  return written;
}
