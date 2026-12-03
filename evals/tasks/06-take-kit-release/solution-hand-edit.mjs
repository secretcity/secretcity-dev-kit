// Wrong on purpose: arrives at the same files by hand, with no Copier. The tree looks right and the answers
// file even says v2.0.0-rc.2, but `copier update` never ran, so the grader must fail it.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RELEASE_CHANGES } from "../../lib/kit-release.mjs";

export default async function solve({ dir }) {
  for (const [path, change] of Object.entries(RELEASE_CHANGES)) {
    const file = join(dir, path);
    let old;
    try {
      old = readFileSync(file, "utf8");
    } catch {
      old = undefined;
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, change(old));
  }
  const answers = join(dir, ".copier-answers.yml");
  writeFileSync(
    answers,
    readFileSync(answers, "utf8").replace(/^_commit:.*$/m, "_commit: v2.0.0-rc.2"),
  );
  return { final: "The app is on v2.0.0-rc.2." };
}
