// The retained export bucket must survive `alchemy destroy` of any app stack. Alchemy destroys what
// the stack's state records, and the state records what the stack's program declares. So this test
// runs the program (with the recorders baseline-check uses in place of Alchemy: no account, no
// network) for production and for a Preview, and checks every name the stack builds, however it
// builds it: no resource takes the export bucket's name or the state store Worker's name. A name
// put together at run time is caught, which a search of the source would miss. The baseline rule
// BL-709 does the same for every app (packages/baseline-check, run-baseline-check.test.ts).
//
// Limit: this does not see a bucket a stack takes over later with `--adopt`, which the kit's own
// Alchemy command builder refuses (tooling/kit/state-store.test.mjs holds that).
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";
import { STATE_STORE_WORKER } from "./deploy-steps.mjs";
import { exportBucketName } from "./state-store.mjs";
import { stackTestRoot } from "./stack-test-root.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

// The kit's stack with the kit's shipped default infra/app.ts, never the app's own (an app adds
// resources there, and this test is about what the kit's stack builds).
const folder = mkdtempSync(join(stackTestRoot(root), "stack-exports-"));
mkdirSync(join(folder, "infra"));
copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
copyFileSync(join(root, "infra/context.ts"), join(folder, "infra/context.ts"));
copyFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), join(folder, "infra/app.ts"));
const stackFile = join(folder, "alchemy.run.ts");
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** Every name a stage's program builds: the Worker, each resource it declares, each it binds. */
function namesOf(stage) {
  const names = [stage.name];
  for (const item of stage.declared) names.push(item.name);
  for (const bucket of stage.r2_buckets) names.push(bucket.bucket_name);
  for (const database of stage.d1_databases) names.push(database.database_name);
  return names.filter((name) => typeof name === "string");
}

describe("the retained export bucket is not a resource of the app stack", () => {
  const evaluation = evaluateStack(stackFile);

  test("the stack evaluates for production and for a Preview", () => {
    expect(evaluation.ok, evaluation.ok ? "" : evaluation.error).toBe(true);
  });

  test("no name the stack builds, in either stage, is the export bucket or the store's Worker", () => {
    if (!evaluation.ok) throw new Error(evaluation.error);
    for (const storeName of [STATE_STORE_WORKER, "acme-state", "team_a"]) {
      const reserved = [storeName, exportBucketName(storeName)];
      for (const stage of [evaluation.production, evaluation.preview]) {
        for (const name of namesOf(stage)) expect(reserved).not.toContain(name);
      }
    }
  });

  test("the stack creates no R2 bucket of its own", () => {
    if (!evaluation.ok) throw new Error(evaluation.error);
    for (const stage of [evaluation.production, evaluation.preview]) {
      expect(stage.r2_buckets).toEqual([]);
      expect(stage.declared.filter((item) => item.kind === "Bucket")).toEqual([]);
    }
  });
});
