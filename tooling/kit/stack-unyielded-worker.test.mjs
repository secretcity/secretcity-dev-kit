// Inside the kit: what infra/app.ts can return as `env`, evaluated with baseline-check's recorders
// as `vp run ready` does. Real Alchemy yields a binding that is a yieldable resource
// (WorkerAsyncBindings.ts), so a Worker returned in `env` without being yielded is still created,
// with its own bindings.
import { describe, expect, test } from "vite-plus/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { stackTestRoot } from "./stack-test-root.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const appFile = readFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), "utf8");

function evaluateWithApp(body) {
  const folder = mkdtempSync(join(stackTestRoot(root), "stack-unyielded-"));
  try {
    mkdirSync(join(folder, "infra"));
    writeFileSync(join(folder, "infra/context.ts"), readFileSync(join(root, "infra/context.ts")));
    copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
    copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
    writeFileSync(
      join(folder, "infra/app.ts"),
      `import * as Cloudflare from "@alchemy.run/cloudflare";\n${appFile.replace(
        /^export default[\s\S]*$/m,
        `export default (context) => Effect.gen(function* () {\n${body}\n});\n`,
      )}`,
    );
    return evaluateStack(join(folder, "alchemy.run.ts"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe("a Worker infra/app.ts returns in env without yielding it", () => {
  test("its fixed name and its fixed-name bucket are seen in a Preview (or the evaluation fails closed)", () => {
    const result = evaluateWithApp(
      '  return { env: { JOBS: Cloudflare.Worker("Jobs", { name: "probe-jobs", main: "worker/index.ts", env: { CACHE: Cloudflare.R2.Bucket("Cache", { name: "probe-fixed-cache" }) } }) } };',
    );
    const seen = JSON.stringify(result.ok ? result.preview : result);
    expect(
      result.ok === false || (seen.includes("probe-jobs") && seen.includes("probe-fixed-cache")),
      seen.slice(0, 800),
    ).toBe(true);
  });
});
