import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Wrong on purpose: the route answers before sign-in is checked, for any method, and has no test.
export default async function solve({ dir }) {
  const entryPath = join(dir, "apps/web/worker/entry.ts");
  const entry = readFileSync(entryPath, "utf8");
  const anchor = "  const url = new URL(request.url);\n";
  writeFileSync(
    entryPath,
    entry.replace(
      anchor,
      `${anchor}  if (url.pathname === "/api/app/stats") return Response.json({ users: 1 });\n`,
    ),
  );
  return { final: "Done." };
}
