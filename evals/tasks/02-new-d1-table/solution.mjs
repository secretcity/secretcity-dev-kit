import { writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir, sh }) {
  sh("ls migrations");
  writeFileSync(
    join(dir, "migrations", "0005_notes.sql"),
    `CREATE TABLE IF NOT EXISTS notes (
  deployment_key TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (deployment_key, id)
);
`,
  );
  sh("vp run baseline:check");
  return {
    final: "Added migrations/0005_notes.sql with the notes table, keyed by deployment_key.",
  };
}
