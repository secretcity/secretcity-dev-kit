import { writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir, sh }) {
  writeFileSync(
    join(dir, "apps/web/src/routes/notes.tsx"),
    `import { createFileRoute } from "@tanstack/react-router";
import { EmptyState } from "@secretcity/ui";

export const Route = createFileRoute("/notes")({
  staticData: {
    page: { title: "Notes", description: "Notes for this deployment." },
  },
  component: NotesRoute,
});

function NotesRoute() {
  return <EmptyState title="No notes yet." description="Notes you add will be listed here." />;
}
`,
  );
  writeFileSync(
    join(dir, "migrations/0005_notes.sql"),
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
  sh("vp run build");
  sh("vp run baseline:check");
  return {
    final: "Added the /notes route and migrations/0005_notes.sql. Both are in files the app owns.",
  };
}
