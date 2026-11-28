import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The nearest folder at or above `start` that holds a pnpm-workspace.yaml: the monorepo root.
 * `vp create` runs a generator from the parent folder of the generator's own package (for this one
 * `packages/`), so the app folder is placed from the root, not from where the process starts.
 */
export function findWorkspaceRoot(start: string): string | undefined {
  let current = start;
  while (true) {
    if (existsSync(join(current, "pnpm-workspace.yaml"))) return current;
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}
