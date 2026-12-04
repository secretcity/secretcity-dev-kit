// A newer kit release made on this machine only: a scratch clone of the kit with two annotated tags,
// `v2.0.0-rc.1` at the commit the copy was made from and `v2.0.0-rc.2` one commit later. Nothing is
// pushed and nothing is fetched from a remote. Copier needs tags in PEP 440 form: `-rc.N` works,
// `-rehearsal.1` does not.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { git, run } from "./sh.mjs";

export const FIRST_TAG = "v2.0.0-rc.1";
export const NEXT_TAG = "v2.0.0-rc.2";

/**
 * Clones the kit to `kitDir`, tags `sha` as FIRST_TAG, applies `changes` (a map of kit file path to a
 * function from the old text, or undefined for a new file, to the new text), commits and tags NEXT_TAG.
 * Then points the app at the clone as though it had been copied from FIRST_TAG.
 */
export function prepareRelease({ root, sha, kitDir, appDir, changes }) {
  const cloned = run("git", ["clone", "--quiet", "--no-hardlinks", root, kitDir]);
  if (cloned.status !== 0) throw new Error(`git clone failed: ${cloned.text}`);
  git(kitDir, ["checkout", "-q", "-B", "eval-kit", sha]);
  // Never push this clone anywhere: it has no remote after this.
  git(kitDir, ["remote", "remove", "origin"]);
  git(kitDir, ["tag", "-a", FIRST_TAG, "-m", "release candidate 1"]);
  for (const [path, change] of Object.entries(changes)) {
    const file = join(kitDir, path);
    let old;
    try {
      old = readFileSync(file, "utf8");
    } catch {
      old = undefined;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, change(old));
  }
  git(kitDir, ["add", "-A"]);
  git(kitDir, ["commit", "-q", "-m", "release candidate 2"]);
  git(kitDir, ["tag", "-a", NEXT_TAG, "-m", "release candidate 2"]);

  const answersPath = join(appDir, ".copier-answers.yml");
  const answers = readFileSync(answersPath, "utf8")
    .replace(/^_commit:.*$/m, `_commit: ${FIRST_TAG}`)
    .replace(/^_src_path:.*$/m, `_src_path: ${kitDir}`);
  writeFileSync(answersPath, answers);
  alignKitApp(appDir, FIRST_TAG);
}

/**
 * A kit that records its release in `kit-app.json` (the stay-upgradable manifest) must say the same tag as the
 * answers file, or `kit:upstream-check` fails the untouched copy with a tag mismatch. The suite rewrites the
 * answers to FIRST_TAG, so it rewrites the manifest's `kit.tag` to match. No manifest, nothing to do.
 */
export function alignKitApp(appDir, tag) {
  const path = join(appDir, "kit-app.json");
  if (!existsSync(path)) return false;
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.kit = { ...manifest.kit, tag };
  writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);
  return true;
}

/** The kit-owned edits the newer release makes: a new doc, and a changed line in two kit files. */
export const RELEASE_CHANGES = {
  "docs/eval-release-note.md": () =>
    "# Release note\n\nThis file arrives with the newer kit release.\n",
  "apps/web/worker/entry.ts": (old) => `// Kit release candidate 2.\n${old}`,
  "alchemy.run.ts": (old) => `// Kit release candidate 2.\n${old}`,
};
