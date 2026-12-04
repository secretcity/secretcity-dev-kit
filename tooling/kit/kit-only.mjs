// What only the kit has and an app made from it may lack. `kit:init` removes these entries from a new
// app, and `kit:upstream-check` accepts their absence (and nothing else) in `package.json` and
// `pnpm-workspace.yaml`. Both read this list, so they cannot drift apart. The eval suite (`evals/`)
// is the kit's: `copier.yml` leaves the folder out of every copy.

/** Scripts in the kit's root `package.json` that run the eval suite. */
export const KIT_ONLY_SCRIPTS = ["evals", "evals:graders"];

/** The one `packages:` entry of `pnpm-workspace.yaml` that points at the eval suite. */
export const KIT_ONLY_WORKSPACE_ENTRY = "evals";

/** The workspace line `kit:init` removes, as it is written in the kit's file. */
export const KIT_ONLY_WORKSPACE_LINE = new RegExp(`^ {2}- ${KIT_ONLY_WORKSPACE_ENTRY}\\n`, "m");

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `package.json` text without the lines of the kit-only scripts, and without the comma a removal
 * leaves before the closing brace. Text, not JSON, so it also works on a file that holds merge
 * conflict markers (the 2.0 migration runs after `copier update`, which can leave one).
 */
export function withoutKitOnlyScriptLines(text) {
  const names = KIT_ONLY_SCRIPTS.map(escapeRegExp).join("|");
  return text
    .replace(
      new RegExp(`^[ \\t]*"(?:${names})":[ \\t]*"(?:[^"\\\\\\n]|\\\\.)*",?[ \\t]*\\r?\\n`, "gm"),
      "",
    )
    .replace(/,(\s*\n[ \t]*\})/g, "$1");
}

/** `pnpm-workspace.yaml` text without the kit-only workspace entry. */
export const withoutKitOnlyWorkspaceLine = (text) => text.replace(KIT_ONLY_WORKSPACE_LINE, "");
