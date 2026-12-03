// Grades task 03: the route exists, behaves (a grader-owned test drives it), has a test of its own, and
// the app's own checks (its tests, the Worker type check, baseline-check) pass.
import { copyFileSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { baselineCheck, changedFiles, checks, tail } from "../../lib/check.mjs";
import { vp } from "../../lib/sh.mjs";

const [dir] = process.argv.slice(2);
const here = dirname(fileURLToPath(import.meta.url));
const c = checks("03 new-tool");

const changes = changedFiles(dir);
const workerFiles = changes.filter(
  (change) => change.path.startsWith("apps/web/worker/") && change.status !== "D",
);
const source = workerFiles.filter((change) => !/\.test\.[cm]?[jt]s$/.test(change.path));
const tests = workerFiles.filter((change) => /\.test\.[cm]?[jt]s$/.test(change.path));
c.ok(
  source.some((change) => readFileSync(join(dir, change.path), "utf8").includes("/api/app/stats")),
  "no Worker source file names /api/app/stats",
);
c.ok(
  tests.some((change) => readFileSync(join(dir, change.path), "utf8").includes("/api/app/stats")),
  "no test names /api/app/stats",
);

// The grader's own behaviour test, run against the copy and then removed.
const gradeTest = join(dir, "apps/web/worker/eval-grade-stats.test.ts");
copyFileSync(join(here, "grader.test.ts.txt"), gradeTest);
try {
  const behaviour = vp(dir, ["-C", "apps/web", "test", "run", "worker/eval-grade-stats.test.ts"]);
  c.ok(
    behaviour.status === 0,
    "GET /api/app/stats does not behave (member 200 with a count, no-list person 403, POST refused)",
    tail(behaviour.text, 6),
  );
} finally {
  rmSync(gradeTest, { force: true });
}

const own = vp(dir, ["-C", "apps/web", "test", "run"]);
c.ok(own.status === 0, "the app's own tests fail", tail(own.text));
const types = vp(dir, ["run", "worker:typecheck"]);
c.ok(types.status === 0, "the Worker type check fails", tail(types.text));
const baseline = baselineCheck(dir);
c.ok(
  baseline.exit === 0 && baseline.failedRules.length === 0,
  "baseline-check fails",
  baseline.failedRules.join(",") || tail(baseline.text),
);
c.finish();
