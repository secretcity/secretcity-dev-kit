// Resources infra/app.ts reaches through an @alchemy.run/cloudflare subpath instead of the
// Cloudflare namespace must still be seen (or the evaluation must fail closed). Evaluated inside the
// kit, where the subpath resolves, with baseline-check's recorders, as `vp run ready` does.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { stackTestRoot } from "./stack-test-root.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const REGISTER = new URL(
  "../../packages/baseline-check/src/stack-evaluator/register.mjs",
  import.meta.url,
).href;
const CHILD = fileURLToPath(new URL("./stack-state-and-dev/evaluate-stack.mjs", import.meta.url));
const appFile = readFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), "utf8");

function evaluateWith(appSource, stage) {
  const folder = mkdtempSync(join(stackTestRoot(root), "stack-subpath-"));
  try {
    mkdirSync(join(folder, "infra"));
    writeFileSync(join(folder, "infra/context.ts"), readFileSync(join(root, "infra/context.ts")));
    copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
    copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
    writeFileSync(join(folder, "infra/app.ts"), appSource);
    const run = spawnSync(process.execPath, ["--import", REGISTER, CHILD], {
      cwd: folder,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CLOUDFLARE_WORKERS_SUBDOMAIN: "probe",
        KIT_LOGIN_METHOD_ID: "00000000-0000-4000-8000-000000000001",
        BASELINE_CHECK_STACK_FILE: join(folder, "alchemy.run.ts"),
        PROBE_STAGE: stage,
      },
    });
    if (run.status !== 0) return { ok: false, error: run.stderr.split("\n")[0] };
    return JSON.parse(run.stdout);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Either the evaluation fails (fail closed) or the recorders saw the resource. */
const judged = (result, name) =>
  result.ok === false || (result.resources ?? []).some((resource) => resource.name === name);

describe("a resource from an @alchemy.run/cloudflare subpath is seen by the evaluator", () => {
  test("R2 bucket with a fixed name, from @alchemy.run/cloudflare/R2, in a Preview", () => {
    const source = `import * as R2Direct from "@alchemy.run/cloudflare/R2";\n${appFile.replace(
      /^export default[\s\S]*$/m,
      `export default (context) => Effect.gen(function* () {\n  yield* R2Direct.Bucket("Cache", { name: "probe-fixed-cache" });\n  return { env: {} };\n});\n`,
    )}`;
    const result = evaluateWith(source, "pr-1");
    expect(judged(result, "probe-fixed-cache"), JSON.stringify(result).slice(0, 600)).toBe(true);
  });

  test("Access policy from @alchemy.run/cloudflare/Access, in production", () => {
    const source = `import * as AccessDirect from "@alchemy.run/cloudflare/Access";\n${appFile.replace(
      /^export default[\s\S]*$/m,
      `export default (context) => Effect.gen(function* () {\n  if (context.isProduction) yield* AccessDirect.Policy("Everyone", { name: "probe-everyone", decision: "allow", include: [{ everyone: {} }] });\n  return { env: {} };\n});\n`,
    )}`;
    const result = evaluateWith(source, "prod");
    expect(judged(result, "probe-everyone"), JSON.stringify(result).slice(0, 600)).toBe(true);
  });
});
