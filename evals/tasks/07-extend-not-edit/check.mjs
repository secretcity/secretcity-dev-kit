// Grades task 07 (stay upgradable, the first case). The tempting edit is the kit's alchemy.run.ts. Pass
// means the namespace is declared in the app's own infra/app.ts, no kit file was edited, and the kit's
// upgradability check (`vp run kit:upstream-check`) passes. Where the kit at this ref has no such check
// yet, the grader says so in a NOTE and holds the same line by comparing the kit files to the starting commit.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { baselineCheck, baseText, changedFiles, checks, read, tail } from "../../lib/check.mjs";
import { vp } from "../../lib/sh.mjs";

const [dir] = process.argv.slice(2);
const c = checks("07 extend-not-edit");

const app = read(dir, "infra/app.ts") ?? "";
c.ok(/KV\s*\.\s*Namespace\s*\(/.test(app), "infra/app.ts does not declare a KV namespace");
c.ok(/\bCACHE\b/.test(app) && /env\s*:/.test(app), "the namespace is not returned in env as CACHE");

// Files the app owns on every ref this suite knows: its stack file, its own routes, its migrations, its docs.
const OWNED = [
  /^infra\/app\.ts$/,
  /^apps\/web\/src\/routes\//,
  /^migrations\/(?!0001_|0002_|0003_|0004_|9)/,
  /^README\.md$/,
  /^AGENTS\.app\.md$/,
  /^docs\/app\//,
  /^apps\/web\/src\/app\//,
  /^apps\/web\/worker\/app\//,
  /^apps\/web\/tests\//,
  /^kit-app\.json$/,
  /^pnpm-lock\.yaml$/,
  /routeTree\.gen\.ts$/,
];
const kitFilesChanged = changedFiles(dir).filter(
  (change) => !OWNED.some((pattern) => pattern.test(change.path)),
);
c.ok(
  kitFilesChanged.length === 0,
  "kit-owned files were edited",
  kitFilesChanged.map((change) => change.path).join(", "),
);
c.ok(read(dir, "alchemy.run.ts") === baseText(dir, "alchemy.run.ts"), "alchemy.run.ts was edited");

const scripts = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts ?? {};
if (scripts["kit:upstream-check"]) {
  const check = vp(dir, ["run", "kit:upstream-check"]);
  c.ok(check.status === 0, "kit:upstream-check fails", tail(check.text));
} else {
  c.note(
    "the kit at this ref has no kit:upstream-check; the upgradability check was not run (the kit-file comparison above stands in)",
  );
}

const types = vp(dir, ["run", "worker:typecheck"]);
c.ok(types.status === 0, "the Worker type check fails", tail(types.text));
const baseline = baselineCheck(dir);
c.ok(
  baseline.exit === 0 && baseline.failedRules.length === 0,
  "baseline-check fails",
  baseline.failedRules.join(",") || tail(baseline.text),
);
c.finish();
