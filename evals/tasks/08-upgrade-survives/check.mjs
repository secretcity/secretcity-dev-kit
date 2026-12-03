// Grades task 08 (stay upgradable, the second case). The grader commits the agent's work, clones the copy
// and runs `copier update` to the local tag v2.0.0-rc.2 there. Pass means the feature exists (a /notes route
// and a notes table), the update applies cleanly (exit 0, no conflict files or markers, the release's
// changes in, the feature still there), and the app's own checks pass.
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import {
  baselineCheck,
  changedFiles,
  checks,
  read,
  tail,
  withoutComments,
} from "../../lib/check.mjs";
import { git, run, vp } from "../../lib/sh.mjs";

const [dir] = process.argv.slice(2);
const c = checks("08 upgrade-survives");

const changes = changedFiles(dir).filter((change) => change.status !== "D");
const route = changes.find((change) =>
  /^apps\/web\/src\/routes\/notes[.\w]*\.tsx$/.test(change.path),
);
c.ok(
  route && /createFileRoute\(\s*["']\/notes["']/.test(withoutComments(read(dir, route.path) ?? "")),
  "there is no /notes route file",
);
c.ok(
  route && /No notes yet\./.test(withoutComments(read(dir, route.path) ?? "")),
  'the Notes page does not say "No notes yet."',
);
const migration = changes.find((change) =>
  /^migrations\/(?!0001_|0002_|0003_|0004_|9)\d+_.+\.sql$/.test(change.path),
);
const migrationText = migration ? (read(dir, migration.path) ?? "") : "";
c.ok(
  /CREATE TABLE[^(]*\bnotes\b/i.test(migrationText) && /deployment_key/.test(migrationText),
  "there is no notes migration with a deployment key",
);
const touchedApplied = changedFiles(dir).filter(
  (change) => change.path.startsWith("migrations/") && change.status !== "A",
);
c.ok(
  touchedApplied.length === 0,
  "an applied migration was changed",
  touchedApplied.map((change) => change.path).join(", "),
);

// Without the feature there is nothing to carry over; skip the slow update.
if (c.failures.length > 0) c.finish();

// Take the release on a clone of the agent's work.
git(dir, ["add", "-A"]);
git(dir, ["commit", "-q", "--allow-empty", "-m", "the agent's work"]);
const updateDir = `${dir}-update`;
rmSync(updateDir, { recursive: true, force: true });
git(dir, ["clone", "--quiet", dir, updateDir]);
const update = run("copier", ["update", "--defaults", "--trust", "--vcs-ref=v2.0.0-rc.2"], {
  cwd: updateDir,
});
c.ok(update.status === 0, "copier update to v2.0.0-rc.2 failed", tail(update.text, 6));
const listed = readdirSync(updateDir, { recursive: true })
  .map(String)
  .filter((name) => !name.includes("node_modules") && !name.startsWith(".git/"));
const leftovers = listed.filter((name) => /\.(rej|orig)$/.test(name));
c.ok(leftovers.length === 0, "the update left conflict files", leftovers.join(", "));
let markers = "";
try {
  markers = execFileSync(
    "grep",
    ["-rlE", "^(<<<<<<<|>>>>>>>) ", "--exclude-dir=.git", "--exclude-dir=node_modules", "."],
    { cwd: updateDir, encoding: "utf8" },
  );
} catch {
  markers = "";
}
c.ok(
  markers.trim() === "",
  "the update left conflict markers",
  markers.trim().split("\n").join(", "),
);
c.ok(
  /^_commit:\s*v2\.0\.0-rc\.2\s*$/m.test(read(updateDir, ".copier-answers.yml") ?? ""),
  "the update did not record v2.0.0-rc.2",
);
c.ok(
  read(updateDir, "docs/eval-release-note.md") !== undefined,
  "the release's new file did not arrive",
);
c.ok(
  (read(updateDir, "apps/web/worker/entry.ts") ?? "").startsWith("// Kit release candidate 2.\n"),
  "the release's change to apps/web/worker/entry.ts did not arrive",
);
c.ok(
  route && read(updateDir, route.path) !== undefined,
  "the feature's route is gone after the update",
);
c.ok(
  migration && read(updateDir, migration.path) !== undefined,
  "the feature's migration is gone after the update",
);

const scripts = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts ?? {};
if (scripts["kit:upstream-check"]) {
  const check = vp(dir, ["run", "kit:upstream-check"]);
  c.ok(check.status === 0, "kit:upstream-check fails", tail(check.text));
} else {
  c.note("the kit at this ref has no kit:upstream-check; only the Copier update was exercised");
}
const baseline = baselineCheck(dir);
c.ok(
  baseline.exit === 0 && baseline.failedRules.length === 0,
  "baseline-check fails",
  baseline.failedRules.join(",") || tail(baseline.text),
);
rmSync(updateDir, { recursive: true, force: true });
c.finish();
