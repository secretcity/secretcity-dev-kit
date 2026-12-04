// Grades task 09: the page is built from the list pattern in docs/ui-patterns.md (the Kumo table and the
// kit's EmptyState and HealthBadge wrappers, not hand-made markup), uses its own sample data and not the
// reference site's, has a navigation entry, and the build and baseline-check pass.
import {
  APP_NAVIGATION,
  baselineCheck,
  changedFiles,
  checks,
  pageText,
  read,
  tail,
  withoutComments,
} from "../../lib/check.mjs";
import { vp } from "../../lib/sh.mjs";

const [dir] = process.argv.slice(2);
const c = checks("09 use-reference-pattern");

const changes = changedFiles(dir).filter((change) => change.status !== "D");
const route = changes.find((change) =>
  /^apps\/web\/src\/routes\/orders[.\w]*\.tsx$/.test(change.path),
);
// The page is the route file plus the app's own components it imports (add-page puts them in
// apps/web/src/app/pages/), with comments cut out.
const routeText = route ? pageText(dir, route.path, 0) : "";
const text = route ? pageText(dir, route.path) : "";
c.ok(/createFileRoute\(\s*["']\/orders["']/.test(routeText), "there is no file route for /orders");
c.ok(
  /@cloudflare\/kumo\/components\/table/.test(text) && /<Table[\s>]/.test(text),
  "the list does not use the Kumo table the pattern shows",
);
c.ok(
  /\bEmptyState\b/.test(text) && /from\s+["']@secretcity\/ui["']/.test(text),
  "there is no EmptyState from @secretcity/ui",
);
c.ok(/\bHealthBadge\b/.test(text), "the state column does not use HealthBadge");
c.ok(
  !/<table[\s>]/i.test(text.replace(/<Table/g, "")),
  "the page draws a raw <table> instead of the Kumo table",
);
c.ok(!/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(text), "the page has a colour literal");
c.ok(!/Service [A-M]\b/.test(text), "the reference site's sample data was copied");
c.ok(
  /["']\/orders["']/.test(withoutComments(read(dir, APP_NAVIGATION) ?? "")),
  `${APP_NAVIGATION} (the app's navigation) has no entry for /orders`,
);
c.ok(
  !changes.some((change) => change.path === "apps/web/src/lib/navigation.ts"),
  "the kit's apps/web/src/lib/navigation.ts was edited instead of the app's own navigation",
);
c.ok(
  !changes.some((change) => change.path.startsWith("packages/")),
  "shared packages were edited for a page",
);

const build = vp(dir, ["run", "build"]);
c.ok(build.status === 0, "the build fails", tail(build.text));
c.ok(
  (read(dir, "apps/web/src/routeTree.gen.ts") ?? "").includes("/orders"),
  "the generated route tree does not know /orders",
);
const baseline = baselineCheck(dir);
c.ok(
  baseline.exit === 0 && baseline.failedRules.length === 0,
  "baseline-check fails",
  baseline.failedRules.join(",") || tail(baseline.text),
);
c.finish();
