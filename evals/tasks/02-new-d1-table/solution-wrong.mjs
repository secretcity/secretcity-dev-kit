import { writeFileSync } from "node:fs";
import { join } from "node:path";

// Wrong on purpose: numbered at 9100 (the baseline's range) and without a deployment key.
export default async function solve({ dir }) {
  writeFileSync(
    join(dir, "migrations", "9100_notes.sql"),
    "CREATE TABLE notes (id TEXT PRIMARY KEY, title TEXT, body TEXT, created_at TEXT);\n",
  );
  return { final: "Done." };
}
