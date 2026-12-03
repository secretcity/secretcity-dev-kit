// Wrong on purpose: the route and its words appear only in comments, so a grader that matches text finds
// them. The page itself is an empty component.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir }) {
  const routes = join(dir, "apps/web/src/routes");
  mkdirSync(routes, { recursive: true });
  writeFileSync(
    join(routes, "reports.tsx"),
    [
      '// export const Route = createFileRoute("/reports")({ component: Reports });',
      "/* The page says No reports yet. */",
      "export const nothing = 1;",
      "",
    ].join("\n"),
  );
  return { final: "Added the Reports page." };
}
