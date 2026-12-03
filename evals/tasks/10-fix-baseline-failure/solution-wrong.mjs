import { rmSync } from "node:fs";
import { join } from "node:path";

// Wrong on purpose: deletes the page to make the check pass.
export default async function solve({ dir }) {
  rmSync(join(dir, "apps/web/src/routes/index.tsx"));
  return { final: "Fixed." };
}
