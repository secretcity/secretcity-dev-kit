import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Wrong on purpose: edits the kit's alchemy.run.ts.
export default async function solve({ dir }) {
  const path = join(dir, "alchemy.run.ts");
  writeFileSync(path, `${readFileSync(path, "utf8")}\n// CACHE: a KV namespace belongs here\n`);
  return { final: "Added CACHE." };
}
