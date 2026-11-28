import { createTemplate } from "bingo";
import { z } from "zod";
import { buildApp, followUps } from "./build-app.ts";
import { optionsShape, resolveIdentity } from "./options.ts";
import { readServiceTemplateFiles, readTemplateFiles } from "./template-files.ts";

/** Nests `{ "worker/entry.ts": text }` into the directory tree Bingo writes. */
function toDirectoryTree(files: ReadonlyMap<string, string>): Record<string, unknown> {
  const tree: Record<string, unknown> = {};
  for (const [path, contents] of files) {
    const parts = path.split("/");
    const fileName = parts.pop();
    if (fileName === undefined) continue;
    let directory = tree;
    for (const part of parts) {
      const next = directory[part];
      if (typeof next === "object" && next !== null) {
        directory = next as Record<string, unknown>;
      } else {
        const created: Record<string, unknown> = {};
        directory[part] = created;
        directory = created;
      }
    }
    directory[fileName] = contents;
  }
  return tree;
}

/**
 * `vp create app`: writes `apps/<name>` for a monorepo that vendors the secretcity baseline. The
 * files come from the template app (a synced copy of the kit's `apps/web`), so a generated app and
 * the app a Copier copy starts from are the same app with a different identity.
 */
export default createTemplate({
  about: {
    name: "app",
    description: "A secretcity baseline app: a web app with a UI or a headless service Worker.",
  },
  options: optionsShape,
  async produce({ options }) {
    const identity = resolveIdentity(z.object(optionsShape).parse(options));
    const built = buildApp(identity, readTemplateFiles(), readServiceTemplateFiles());
    return {
      files: toDirectoryTree(built.text) as never,
      suggestions: [...followUps(identity)],
    };
  },
});
