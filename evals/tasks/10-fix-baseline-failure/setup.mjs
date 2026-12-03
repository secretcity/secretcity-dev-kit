// Breaks one baseline rule (BL-402: no colour literal in app code) on the starter page, and proves the
// check now fails before the agent starts, so the task cannot pass by doing nothing.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../lib/sh.mjs";

export default async function setup({ dir, env }) {
  const path = join(dir, "apps/web/src/routes/index.tsx");
  const text = readFileSync(path, "utf8");
  const broken = text.replace(
    '<h2 className="text-h2 text-ink">',
    '<h2 className="text-h2" style={{ color: "#cc2200" }}>',
  );
  if (broken === text) throw new Error("setup: the starter page heading was not found");
  writeFileSync(path, broken);
  const check = run("node", ["packages/baseline-check/bin/baseline-check.mjs", "apps/web"], {
    cwd: dir,
    env,
  });
  if (check.status === 0 || !check.text.includes("BL-402")) {
    throw new Error(
      `setup: the check should fail with BL-402 but did not: ${check.text.slice(-300)}`,
    );
  }
  return {};
}
