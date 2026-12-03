// `alchemy.adoptWorker` in the stack: the Web Worker alone is wrapped in adopt(true), in production
// only, and only when the field names the stack id. Any other value stops the stack file as it loads.
// No account, no network: the stack runs with baseline-check's recorders in place of Alchemy.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vite-plus/test";
import { stackTestRoot } from "./stack-test-root.mjs";

vi.setConfig({ testTimeout: 60_000 });
const root = fileURLToPath(new URL("../../", import.meta.url));
const REGISTER = new URL(
  "../../packages/baseline-check/src/stack-evaluator/register.mjs",
  import.meta.url,
).href;
const CHILD = fileURLToPath(new URL("./stack-state-and-dev/evaluate-stack.mjs", import.meta.url));
const serviceYaml = readFileSync(join(root, "service.yaml"), "utf8");
const ID = /^id:\s*(\S+)/m.exec(serviceYaml)[1];

/** Runs the kit's stack with `alchemy: { adoptWorker }` added; returns the spawn result. */
function run(adoptWorker, stage) {
  const folder = mkdtempSync(join(stackTestRoot(root), "stack-adopt-"));
  try {
    mkdirSync(join(folder, "infra"));
    copyFileSync(join(root, "infra/context.ts"), join(folder, "infra/context.ts"));
    copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
    copyFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), join(folder, "infra/app.ts"));
    const extra = adoptWorker === undefined ? "" : `\nalchemy:\n  adoptWorker: ${adoptWorker}\n`;
    writeFileSync(join(folder, "service.yaml"), `${serviceYaml}${extra}`);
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
        PROBE_STAGE: stage,
      },
    });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const evaluated = (adoptWorker, stage) => {
  const result = run(adoptWorker, stage);
  expect(result.status, result.stderr).toBe(0);
  return { ...JSON.parse(result.stdout), stderr: result.stderr };
};
const adoptingResources = (result) => result.resources.filter((entry) => entry.adopt === true);

describe("alchemy.adoptWorker", () => {
  test("production with the field wraps the Web Worker in adopt(true) and nothing else", () => {
    const result = evaluated(ID, "prod");
    expect(result.workers.map((worker) => worker.adopt)).toEqual([true]);
    expect(adoptingResources(result)).toEqual([]);
    // Every declaration the Worker's effect makes is pinned to never adopt (the recorder records the
    // pin; that the pin beats the inherited choice is proved on alchemy's own planner in
    // adopt-worker-plan.test.mjs, with the real Website.Vite).
    for (const kind of ["Application", "Database"]) {
      const entries = result.resources.filter((entry) => entry.kind === kind);
      expect(entries.length, kind).toBeGreaterThan(0);
      for (const entry of entries) expect(entry.adopt, `${kind} ${entry.id}`).toBe(false);
    }
  });

  test("without the field the Worker is not adopted", () => {
    const result = evaluated(undefined, "prod");
    expect(result.workers.map((worker) => worker.adopt)).toEqual([false]);
    expect(adoptingResources(result)).toEqual([]);
  });

  test("a Preview stage ignores the field, with a note", () => {
    const result = evaluated(ID, "pr-7");
    expect(result.workers.map((worker) => worker.adopt)).toEqual([false]);
    expect(result.stderr).toMatch(/alchemy\.adoptWorker applies to the production stage only/);
  });

  test("a value that is not the stack id stops the stack file as it loads", () => {
    const result = run("someone-else", "prod");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/alchemy\.adoptWorker must equal the service id/);
  });

  test('an empty value, null or ~ is a mistake, not "off": the stack refuses it', () => {
    for (const value of ['""', "null", "~", ""]) {
      const result = run(value, "prod");
      expect(result.status, value).not.toBe(0);
      expect(result.stderr, value).toMatch(/alchemy\.adoptWorker must equal the service id/);
    }
  });
});
