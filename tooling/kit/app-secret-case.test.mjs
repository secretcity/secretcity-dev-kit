// Review probes, round 10 of pull request 9: a real plan or deploy is never an evaluation, and the
// deploy credential is never an app secret. No account, no network: every spawned process gets an
// empty HOME and a PATH that holds only Node.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { resolveAppSecret } from "../../packages/app-worker/src/app-secret.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const REGISTER = fileURLToPath(
  new URL("../../packages/baseline-check/src/stack-evaluator/register.mjs", import.meta.url),
);
const STACK_MODE = new URL("../../packages/app-worker/src/stack-mode.mjs", import.meta.url).href;
const emptyHome = mkdtempSync(join(tmpdir(), "review-9-r10-home-"));
afterAll(() => rmSync(emptyHome, { recursive: true, force: true }));
const isolated = (extra = {}) => ({ PATH: dirname(process.execPath), HOME: emptyHome, ...extra });

const real = { isEvaluation: false, isLocalDev: false };
const DEPLOY_VALUE = "deploy-credential-value-r10";

describe("context.secret refuses the deploy credential and the tooling's names in every case", () => {
  test.each([
    "CLOUDFLARE_API_TOKEN",
    "ALCHEMY_PASSWORD",
    "ALCHEMY_STATE_TOKEN",
    "BASELINE_CHECK_STACK_FILE",
  ])("%s is refused, in a real run and an evaluation, before anything is read", (name) => {
    for (const isEvaluation of [true, false]) {
      let reads = 0;
      let message = "";
      try {
        resolveAppSecret(name, {
          isEvaluation,
          isLocalDev: false,
          read: () => {
            reads += 1;
            return DEPLOY_VALUE;
          },
        });
      } catch (error) {
        message = error.message;
      }
      expect(message).toContain(name);
      expect(message).not.toContain(DEPLOY_VALUE);
      expect(reads).toBe(0);
    }
  });

  // On Windows process.env is case-insensitive, so process.env["cloudflare_api_token"] is the deploy
  // token. The read below behaves the same way.
  test.each([
    "cloudflare_api_token",
    "Cloudflare_Api_Token",
    "alchemy_password",
    "Alchemy_State_Token",
    "baseline_check_stack_file",
  ])("PROBE-R10-CASE: the case variant %s is refused too", (name) => {
    const windowsEnv = Object.fromEntries(
      [
        "CLOUDFLARE_API_TOKEN",
        "ALCHEMY_PASSWORD",
        "ALCHEMY_STATE_TOKEN",
        "BASELINE_CHECK_STACK_FILE",
      ].map((key) => [key, DEPLOY_VALUE]),
    );
    const read = (key) => windowsEnv[key.toUpperCase()];
    expect(() => resolveAppSecret(name, { ...real, read })).toThrow(/never be bound/);
  });

  test("control: an ordinary name such as APP_API_KEY is accepted", () => {
    expect(resolveAppSecret("APP_API_KEY", { ...real, read: () => "app-value" })).toBe("app-value");
  });

  test.each(["CLOUDFLARE_API_TOKEN ", "CLOUDFLARE_API_TOKEN​", "СLOUDFLARE_API_TOKEN"])(
    "a lookalike name %j never returns the deploy credential: refused or fails closed",
    (name) => {
      const read = (key) => ({ CLOUDFLARE_API_TOKEN: DEPLOY_VALUE })[key];
      expect(() => resolveAppSecret(name, { ...real, read })).toThrow();
    },
  );
});

describe("the evaluation mark cannot reach a real Alchemy", () => {
  test("NODE_OPTIONS=--import register.mjs sets the mark only together with the recorders", () => {
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const m = await import(${JSON.stringify(STACK_MODE)});
const a = await import("alchemy");
const c = await import("@alchemy.run/cloudflare");
process.stdout.write(JSON.stringify({
  isEvaluation: m.loadedMode.isEvaluation,
  alchemyIsRecorder: "current" in a && a.localState().local === true,
  cloudflareIsRecorder: import.meta.resolve("@alchemy.run/cloudflare").includes("stack-evaluator"),
}));`,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: isolated({
          NODE_OPTIONS: `--import=${REGISTER}`,
          // What the evaluator child's environment carries beside the hook's mark.
          BASELINE_CHECK_STACK_FILE: join(root, "alchemy.run.ts"),
        }),
      },
    );
    expect(run.stderr).toBe("");
    expect(JSON.parse(run.stdout)).toEqual({
      isEvaluation: true,
      alchemyIsRecorder: true,
      cloudflareIsRecorder: true,
    });
  });

  test.each(["alchemy.run.ts", "packages/create-app/template/app/alchemy.run.ts"])(
    "%s: nothing app-owned is evaluated before stack-mode reads the mark",
    (file) => {
      const source = readFileSync(join(root, file), "utf8");
      const imports = [...source.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gms)].map((m) => m[1]);
      const at = imports.indexOf("@secretcity/app-worker/stack-mode");
      expect(at).toBeGreaterThan(-1);
      const before = imports.slice(0, at).filter((specifier) => specifier.startsWith("."));
      expect(before).toEqual(["./infra/context.ts"]);
      const contextFile = join(dirname(join(root, file)), "infra/context.ts");
      const runtimeImports = readFileSync(contextFile, "utf8")
        .split("\n")
        .filter((line) => /^import\s/.test(line) && !/^import type\s/.test(line));
      expect(runtimeImports).toEqual([]);
    },
  );
});

// `deploy.mjs` is not an apply path any more (it prints the two-step path and exits 2, starting nothing),
// so it cannot bind a placeholder. The same refusal now lives in the guarded commands: infra:apply, and
// infra:plan and infra:drift with their engines (infra-apply.test.mjs, infra-plan.test.mjs), and the
// engine child never receives BASELINE_CHECK_* (infra-engine-env.test.mjs).
describe("deploy.mjs with a leftover BASELINE_CHECK_* starts nothing and prints no value", () => {
  test.each([["deploy", "--stage", "prod"], ["deploy"], ["plan"], ["state-export"]])(
    "deploy.mjs %s",
    (...args) => {
      const run = spawnSync(process.execPath, ["tooling/kit/deploy.mjs", ...args], {
        cwd: root,
        encoding: "utf8",
        env: isolated({ BASELINE_CHECK_ANYTHING: "value-must-not-print-r10" }),
      });
      expect(run.status).toBe(2);
      expect(run.stderr).toContain("infra:apply");
      expect(run.stdout + run.stderr).not.toContain("value-must-not-print-r10");
    },
  );
});
