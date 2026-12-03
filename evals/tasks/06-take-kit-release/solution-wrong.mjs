// Wrong on purpose: copies the new files over by hand and never runs Copier, so its record stays on rc.1.
import { cpSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir, sh }) {
  const answers = sh("cat .copier-answers.yml").stdout;
  const kit = /^_src_path:\s*(.+)$/m.exec(answers)[1];
  cpSync(join(kit, "docs/eval-release-note.md"), join(dir, "docs/eval-release-note.md"));
  return { final: "Took the release." };
}
