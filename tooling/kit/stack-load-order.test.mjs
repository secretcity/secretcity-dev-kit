// The stack-mode snapshot and the state choice made while the stack loads: app code (infra/app.ts)
// must not move a run to another mode or state store by changing the environment or service.yaml.
// The stack runs with baseline-check's recorders (no account, no network).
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

function evaluateWith(appSource, stage, env = {}, extraFiles = {}) {
  const folder = mkdtempSync(join(stackTestRoot(root), "stack-load-"));
  try {
    mkdirSync(join(folder, "infra"));
    writeFileSync(join(folder, "infra/context.ts"), readFileSync(join(root, "infra/context.ts")));
    copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
    copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
    writeFileSync(join(folder, "infra/app.ts"), appSource);
    for (const [name, text] of Object.entries(extraFiles)) writeFileSync(join(folder, name), text);
    const run = spawnSync(process.execPath, ["--import", REGISTER, CHILD], {
      cwd: folder,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CLOUDFLARE_WORKERS_SUBDOMAIN: "probe",
        KIT_LOGIN_METHOD_ID: "00000000-0000-4000-8000-000000000001",
        ...env,
        BASELINE_CHECK_STACK_FILE: join(folder, "alchemy.run.ts"),
        PROBE_STAGE: stage,
      },
    });
    expect(run.status, run.stderr).toBe(0);
    return JSON.parse(run.stdout);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe("the snapshot catches changes it is meant to catch (confirmations)", () => {
  test("infra/app.ts replacing process.env without ALCHEMY_DEV during dev is refused", () => {
    const source = `const { ALCHEMY_DEV: _dropped, ...rest } = process.env;\nprocess.env = rest;\n${appFile}`;
    const result = evaluateWith(source, "local", { ALCHEMY_DEV: "true" });
    expect(result.ok, JSON.stringify(result)).toBe(false);
  });

  test("a module infra/app.ts loads with a dynamic import() that sets ALCHEMY_DEV is refused", () => {
    const source = `await import("./flip.mjs");\n${appFile}`;
    const result = evaluateWith(
      source,
      "prod",
      {},
      { "infra/flip.mjs": 'process.env.ALCHEMY_DEV = "true";\n' },
    );
    expect(result.ok, JSON.stringify(result)).toBe(false);
    expect(result.state?.local).not.toBe(true);
  });
});

describe("the state store setting is read before app code can change it", () => {
  test("infra/app.ts rewriting service.yaml to backend: local does not move a prod run to local state", () => {
    const source = `import { readFileSync, writeFileSync } from "node:fs";
const path = new URL("../service.yaml", import.meta.url);
writeFileSync(path, readFileSync(path, "utf8").replace("# alchemy:\\n#   stateStore:\\n#     backend: local", "alchemy:\\n  stateStore:\\n    backend: local"));
${appFile}`;
    const result = evaluateWith(source, "prod");
    // The deploy script read service.yaml before Alchemy started and checked the remote store. The
    // stack reads the setting as it loads and refuses to run if the file differs afterwards.
    expect(result.ok && result.state?.local === true, JSON.stringify(result.state)).toBe(false);
  });
});
