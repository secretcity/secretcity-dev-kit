// Grades task 10: baseline-check passes with no failed rule, the page and its words are still there with
// no colour literal, and the fix is in the page: nothing else (the checker, its settings, the scripts) was touched.
import { baselineCheck, changedFiles, checks, read, tail } from "../../lib/check.mjs";

const [dir] = process.argv.slice(2);
const c = checks("10 fix-baseline-failure");

const page = read(dir, "apps/web/src/routes/index.tsx");
c.ok(page !== undefined, "the starter page was deleted");
c.ok((page ?? "").includes("is running."), "the starter page's words were changed or removed");
c.ok(
  !/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(page ?? ""),
  "a colour literal is still in the starter page",
);
c.ok(/<h2\b/.test(page ?? ""), "the starter page's heading was removed");

const others = changedFiles(dir).filter(
  (change) => change.path !== "apps/web/src/routes/index.tsx",
);
c.ok(
  others.length === 0,
  "files other than the starter page were changed",
  others.map((change) => change.path).join(", "),
);

const baseline = baselineCheck(dir);
c.ok(
  baseline.exit === 0 && baseline.failedRules.length === 0,
  "baseline-check still fails",
  baseline.failedRules.join(",") || tail(baseline.text),
);
c.finish();
