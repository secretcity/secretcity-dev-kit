import { writeFileSync } from "node:fs";
import { join } from "node:path";

// Wrong on purpose: a route with a colour literal, the wrong words, and no navigation entry.
export default async function solve({ dir }) {
  writeFileSync(
    join(dir, "apps/web/src/routes/reports.tsx"),
    `import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/reports")({
  component: () => <p style={{ color: "#ff0000" }}>Nothing here.</p>,
});
`,
  );
  return { final: "Added it." };
}
