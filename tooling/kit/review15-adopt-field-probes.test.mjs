// Review 12, round 15 probes (reviewer): alchemy.adoptWorker values that are not exactly the id are
// refused by the stack as it loads and by the catalog validator. Same harness as stack-adopt-worker.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describe, expect, test, vi } from "vite-plus/test";
import { stackTestRoot } from "./stack-test-root.mjs";
import { validateServiceManifestV3 } from "../catalog/src/validate-service-manifest.mjs";

vi.setConfig({ testTimeout: 60_000 });
const root = fileURLToPath(new URL("../../", import.meta.url));
const REGISTER = new URL(
  "../../packages/baseline-check/src/stack-evaluator/register.mjs",
  import.meta.url,
).href;
const CHILD = fileURLToPath(new URL("./stack-state-and-dev/evaluate-stack.mjs", import.meta.url));
const serviceYaml = readFileSync(join(root, "service.yaml"), "utf8");
const ID = /^id:\s*(\S+)/m.exec(serviceYaml)[1];

function load(yamlValue) {
  const folder = mkdtempSync(join(stackTestRoot(root), "stack-adopt-probe-"));
  try {
    mkdirSync(join(folder, "infra"));
    copyFileSync(join(root, "infra/context.ts"), join(folder, "infra/context.ts"));
    copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
    copyFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), join(folder, "infra/app.ts"));
    writeFileSync(
      join(folder, "service.yaml"),
      `${serviceYaml}\nalchemy:\n  adoptWorker: ${yamlValue}\n`,
    );
    return spawnSync(process.execPath, ["--import", REGISTER, CHILD], {
      cwd: folder,
      encoding: "utf8",
      timeout: 60_000,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CLOUDFLARE_WORKERS_SUBDOMAIN: "probe",
        KIT_LOGIN_METHOD_ID: "00000000-0000-4000-8000-000000000001",
        BASELINE_CHECK_STACK_FILE: join(folder, "alchemy.run.ts"),
        PROBE_STAGE: "prod",
      },
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

// Replace the first ASCII character with its fullwidth equivalent, even
// for a generated id such as "sprout" with neither an a nor an e.
const lookalike = String.fromCharCode(ID.charCodeAt(0) + 0xfee0) + ID.slice(1);
const refused = {
  upper: JSON.stringify(ID.toUpperCase()),
  "leading space (quoted)": JSON.stringify(` ${ID}`),
  "trailing newline (quoted)": JSON.stringify(`${ID}\n`),
  "zero-width space": JSON.stringify(`${ID}​`),
  lookalike: JSON.stringify(lookalike),
  number: "1",
  boolean: "true",
  list: `[${ID}]`,
  map: `{ name: ${ID} }`,
  "another id": ID === "someone-else" ? "different" : "someone-else",
};

describe("round 15: adoptWorker values other than the id", () => {
  for (const [label, value] of Object.entries(refused)) {
    test(`stack load refuses ${label}`, () => {
      const result = load(value);
      expect(result.status).not.toBe(0);
      expect(result.stderr).toMatch(/alchemy\.adoptWorker must equal the service id/);
    });
    test(`catalog validator refuses ${label}`, () => {
      const manifest = parse(`${serviceYaml}\nalchemy:\n  adoptWorker: ${value}\n`);
      const errors =
        validateServiceManifestV3(manifest, root).errors ??
        validateServiceManifestV3(manifest, root);
      expect(JSON.stringify(errors)).toMatch(/adoptWorker must equal service\.id/);
    });
  }
  test("the exact id, plain, loads", () => {
    expect(load(ID).status).toBe(0);
  });
});
