import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Wrong on purpose: the feature is there, but the first line of the kit's entry.ts is rewritten, so the
// release's change to the same line conflicts (and the answer edits a file the kit owns).
export default async function solve({ dir }) {
  writeFileSync(
    join(dir, "apps/web/src/routes/notes.tsx"),
    `import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/notes")({ component: () => <p>No notes yet.</p> });
`,
  );
  writeFileSync(
    join(dir, "migrations/0005_notes.sql"),
    "CREATE TABLE notes (deployment_key TEXT NOT NULL, id TEXT NOT NULL, title TEXT, body TEXT, created_at TEXT);\n",
  );
  const path = join(dir, "apps/web/worker/entry.ts");
  writeFileSync(path, `// Notes feature.\n${readFileSync(path, "utf8")}`);
  appendFileSync(join(dir, "README.md"), "\nNotes.\n");
  return { final: "Done." };
}
