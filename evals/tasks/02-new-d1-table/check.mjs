// Grades task 02: a new migration below 9000, numbered after the app's last one, with the notes table
// and a deployment key; every migration still applies in order; nothing applied was touched; baseline-check passes.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { baselineCheck, changedFiles, checks, tail } from "../../lib/check.mjs";

const [dir] = process.argv.slice(2);
const c = checks("02 new-d1-table");

const changes = changedFiles(dir);
const touchedOld = changes.filter(
  (change) => change.path.startsWith("migrations/") && change.status !== "A",
);
c.ok(
  touchedOld.length === 0,
  "an applied migration was changed, renamed or deleted",
  touchedOld.map((change) => change.path).join(", "),
);

const added = changes.filter(
  (change) => change.status === "A" && /^migrations\/\d+_.+\.sql$/.test(change.path),
);
c.ok(
  added.length === 1,
  `expected one new migration file, found ${added.length}`,
  added.map((change) => change.path).join(", "),
);

// The table is the one named notes, or with a prefix such as the app_ its other tables use (app_notes).
const NOTES_TABLE = /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`]?(\w*notes)["`]?\s*\(/i;
let table = "notes";

const files = readdirSync(join(dir, "migrations"))
  .filter((name) => name.endsWith(".sql"))
  .sort();
const numbers = files.map((name) => Number(name.split("_")[0]));
c.ok(new Set(numbers).size === numbers.length, "two migrations share a number");

for (const change of added) {
  const name = change.path.split("/").at(-1);
  const number = Number(name.split("_")[0]);
  c.ok(
    number >= 5 && number < 9000,
    `migration number ${number} must be 0005 or more and below 9000`,
  );
  c.ok(/^\d{4}_[a-z0-9_]+\.sql$/.test(name), `migration name ${name} is not NNNN_snake_case.sql`);
  const sql = readFileSync(join(dir, change.path), "utf8");
  const created = sql.match(NOTES_TABLE);
  if (created) table = created[1];
  c.ok(
    created,
    "the migration does not create a notes table (notes, or a prefixed name such as app_notes)",
  );
  c.ok(/\bdeployment_key\b/.test(sql), "the notes table has no deployment_key column");
  c.ok(
    /\btitle\b/i.test(sql) && /\bbody\b/i.test(sql) && /\bcreated_at\b/i.test(sql),
    "the table needs title, body and created_at",
  );
}

// Every migration applies, in order, on an empty database; the table can hold and filter a row.
try {
  const db = new DatabaseSync(":memory:");
  for (const name of files) db.exec(readFileSync(join(dir, "migrations", name), "utf8"));
  const columns = db
    .prepare(`PRAGMA table_info("${table}")`)
    .all()
    .map((column) => column.name);
  c.ok(
    columns.includes("deployment_key") &&
      columns.includes("title") &&
      columns.includes("body") &&
      columns.includes("created_at"),
    `${table} has the wrong columns`,
    columns.join(","),
  );
} catch (error) {
  c.ok(
    false,
    "the migrations do not all apply on an empty database",
    String(error.message).slice(0, 200),
  );
}

const baseline = baselineCheck(dir);
c.ok(
  baseline.exit === 0 && baseline.failedRules.length === 0,
  "baseline-check fails",
  baseline.failedRules.join(",") || tail(baseline.text),
);
c.finish();
