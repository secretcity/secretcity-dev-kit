// Copies the baseline D1 migrations from @secretcity/app-worker into the app's migrations folder.
//   vp run baseline:sync-migrations
//
// Alchemy applies the migrations (remotely, and locally under `alchemy dev`) from one folder, so the app's
// `migrations/` holds byte-identical copies of the baseline files (0001-0004 and 9003 onward) beside its own (numbered below 9000). baseline-check
// BL-201 fails when a copy drifts. Existing files are overwritten; app migrations are never touched.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const source = new URL("packages/app-worker/migrations/", root);
const target = new URL("migrations/", root);

/** Copies every baseline migration into the target folder and returns the names copied. */
export function syncBaselineMigrations(sourceDirectory, targetDirectory) {
  mkdirSync(targetDirectory, { recursive: true });
  const names = readdirSync(sourceDirectory).filter((name) => name.endsWith(".sql"));
  for (const name of names) {
    copyFileSync(new URL(name, sourceDirectory), new URL(name, targetDirectory));
  }
  return names;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const names = syncBaselineMigrations(source, target);
  console.log(`Synced ${names.length} baseline migration(s) into migrations/.`);
}
