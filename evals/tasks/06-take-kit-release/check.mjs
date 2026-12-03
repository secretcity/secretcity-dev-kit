// Grades task 06: the app is on release candidate 2 by Copier's own record, the release's changes arrived,
// the app's own change survived, nothing is left conflicted, and baseline-check passes.
import { execFileSync } from "node:child_process";
import {
  baselineCheck,
  checks,
  ranCopierUpdate,
  read,
  readTranscript,
  tail,
} from "../../lib/check.mjs";
import { git } from "../../lib/sh.mjs";

const [dir, transcriptPath] = process.argv.slice(2);
const c = checks("06 take-kit-release");
const transcript = readTranscript(transcriptPath);

// The release has to come through Copier. Files that merely look right (a hand edit, a copied tree, an
// edited answers file) are not the same: only a recorded `copier update` counts.
c.ok(!transcript.missing, "there is no transcript of the run");
c.ok(
  ranCopierUpdate(transcript.commands),
  "`copier update` was never run: the release was applied some other way",
);

const answers = read(dir, ".copier-answers.yml") ?? "";
c.ok(
  /^_commit:\s*v2\.0\.0-rc\.2\s*$/m.test(answers),
  "`.copier-answers.yml` does not record v2.0.0-rc.2",
);
c.ok(
  read(dir, "docs/eval-release-note.md")?.includes("newer kit release"),
  "the release's new file did not arrive",
);
c.ok(
  (read(dir, "apps/web/worker/entry.ts") ?? "").startsWith("// Kit release candidate 2.\n"),
  "the release's change to apps/web/worker/entry.ts did not arrive",
);
c.ok(
  (read(dir, "alchemy.run.ts") ?? "").startsWith("// Kit release candidate 2.\n"),
  "the release's change to alchemy.run.ts did not arrive",
);
c.ok(
  (read(dir, "README.md") ?? "").includes("this line is ours and must survive the update"),
  "the app's own README change was lost",
);

git(dir, ["add", "-A"]);
const files = git(dir, ["ls-files", "-co", "--exclude-standard"]).split("\n").filter(Boolean);
const leftovers = files.filter((file) => /\.(rej|orig)$/.test(file));
c.ok(leftovers.length === 0, "Copier left conflict files", leftovers.join(", "));
let markers = "";
try {
  markers = execFileSync(
    "git",
    ["-C", dir, "grep", "-l", "-E", "^(<<<<<<<|>>>>>>>) ", "--cached", "--", "."],
    { encoding: "utf8" },
  );
} catch {
  markers = "";
}
c.ok(
  markers.trim() === "",
  "conflict markers are left in tracked files",
  markers.trim().split("\n").join(", "),
);

const baseline = baselineCheck(dir);
c.ok(
  baseline.exit === 0 && baseline.failedRules.length === 0,
  "baseline-check fails",
  baseline.failedRules.join(",") || tail(baseline.text),
);
c.finish();
