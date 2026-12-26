// What the Alchemy stack and the dev entry must hold, written as an attacker would try them: a
// production or Preview run never uses local state, dev never uses the remote store, the dev entry
// refuses what it does not use, and the built Worker has no local identity (decision 0003, section
// 1). No account, no network: the stack runs with baseline-check's recorders in place of Alchemy,
// and `vp` is a stub.
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vite-plus/test";

// Each case here runs the whole stack in a child process, which takes seconds under load.
vi.setConfig({ testTimeout: 60_000 });
import { localDevInvocation } from "./local-dev.mjs";
import { alchemyInvocation, confirmStoreCurrent } from "./state-store.mjs";
import { stackTestManifest, stackTestRoot } from "./stack-test-root.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const REGISTER = new URL(
  "../../packages/baseline-check/src/stack-evaluator/register.mjs",
  import.meta.url,
).href;
const CHILD = fileURLToPath(new URL("./stack-state-and-dev/evaluate-stack.mjs", import.meta.url));
const STACK_ENV = {
  CLOUDFLARE_WORKERS_SUBDOMAIN: "probe",
  KIT_LOGIN_METHOD_ID: "00000000-0000-4000-8000-000000000001",
};

/**
 * A copy of the kit's stack (alchemy.run.ts, infra/app.ts, service.yaml) in a folder inside the
 * repository, so its imports resolve, with optional edits. Returns the stack file and a cleanup.
 */
function stackCopy({ appFile, serviceYaml } = {}) {
  const folder = mkdtempSync(join(stackTestRoot(root), "stack-copy-"));
  mkdirSync(join(folder, "infra"));
  writeFileSync(join(folder, "infra/context.ts"), readFileSync(join(root, "infra/context.ts")));
  copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
  writeFileSync(
    join(folder, "infra/app.ts"),
    appFile ?? readFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt")),
  );
  writeFileSync(
    join(folder, "service.yaml"),
    serviceYaml ?? readFileSync(join(root, "service.yaml")),
  );
  return {
    file: join(folder, "alchemy.run.ts"),
    dispose: () => rmSync(folder, { recursive: true, force: true }),
  };
}

/** Runs the stack's program for one stage and returns { state, ok, workers, resources, error }. */
function evaluate(stackFile, stage, env = {}) {
  const run = spawnSync(process.execPath, ["--import", REGISTER, CHILD], {
    cwd: join(stackFile, ".."),
    encoding: "utf8",
    timeout: 60_000,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      ...STACK_ENV,
      ...env,
      BASELINE_CHECK_STACK_FILE: stackFile,
      PROBE_STAGE: stage,
    },
  });
  expect(run.status, run.stderr).toBe(0);
  return JSON.parse(run.stdout);
}

describe("a production or Preview run never uses local state, and dev never the remote store", () => {
  test("control: prod without ALCHEMY_DEV uses the remote store and declares the Access application", () => {
    const copy = stackCopy();
    try {
      const result = evaluate(copy.file, "prod");
      expect(result.ok).toBe(true);
      expect(result.state?.local).not.toBe(true);
      expect(result.resources.map((r) => r.kind)).toContain("Application");
    } finally {
      copy.dispose();
    }
  });

  test("ALCHEMY_DEV=true in the environment of a prod run does not give a prod plan on local state", () => {
    const copy = stackCopy();
    try {
      const result = evaluate(copy.file, "prod", { ALCHEMY_DEV: "true" });
      // The stack refuses: ALCHEMY_DEV with a stage other than local dies (stageKind).
      expect(result.ok && result.state?.local === true, JSON.stringify(result)).toBe(false);
    } finally {
      copy.dispose();
    }
  });

  test("infra/app.ts setting ALCHEMY_DEV at module load does not move a prod run to local state", () => {
    const copy = stackCopy({
      appFile: `process.env.ALCHEMY_DEV = "true";\n${readFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), "utf8")}`,
    });
    try {
      const result = evaluate(copy.file, "prod");
      expect(result.ok && result.state?.local === true, JSON.stringify(result)).toBe(false);
    } finally {
      copy.dispose();
    }
  });

  test("a pr-<n> stage never runs on local state, even when service.yaml says backend: local", () => {
    const serviceYaml = stackTestManifest(root, { stateStore: { backend: "local" } });
    expect(serviceYaml).toContain("\nalchemy:\n  stateStore:\n    backend: local");
    const copy = stackCopy({ serviceYaml });
    try {
      const result = evaluate(copy.file, "pr-7");
      // A CI runner's local state is thrown away after the job, so the next deploy would recreate
      // the stage and the close-time destroy would forget it: the stack refuses a Preview here.
      expect(result.ok && result.state?.local === true, JSON.stringify(result)).toBe(false);
    } finally {
      copy.dispose();
    }
  });

  test("the Alchemy invocation for plan, read and deploy does not carry ALCHEMY_DEV to the child", async () => {
    const env = { ALCHEMY_DEV: "true", CLOUDFLARE_ACCOUNT_ID: "a".repeat(32) };
    expect(alchemyInvocation("plan", { env }).env.ALCHEMY_DEV).toBeUndefined();
    expect(
      alchemyInvocation("read", { env, statePath: "secretcity-dev-kit/prod" }).env.ALCHEMY_DEV,
    ).toBeUndefined();
    const stateStore = { backend: "local" };
    const token = await confirmStoreCurrent({
      reader: { get: async () => ({ status: 404, ok: false, body: {} }) },
      accountId: env.CLOUDFLARE_ACCOUNT_ID,
      stateStore,
      expectedVersion: 1,
    });
    expect(
      alchemyInvocation("deploy", { env, stateStore, storeChecked: token }).env.ALCHEMY_DEV,
    ).toBeUndefined();
  });
});

describe("the dev entry refuses what it does not use", () => {
  test("`vp run dev -- --stage prod --yes` is refused, not silently dropped", () => {
    const bin = mkdtempSync(join(tmpdir(), "dev-entry-vp-"));
    try {
      // A stub `vp` that records its arguments, so nothing real starts.
      writeFileSync(join(bin, "vp"), `#!/bin/sh\necho "$@" > "${join(bin, "args")}"\nexit 0\n`);
      chmodSync(join(bin, "vp"), 0o755);
      const run = spawnSync(
        process.execPath,
        [join(root, "tooling/kit/dev.mjs"), "--stage", "prod", "--yes"],
        { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}`, HOME: bin } },
      );
      const started = readdirSync(bin).includes("args");
      expect({ status: run.status, started }).toEqual({
        status: expect.not.stringMatching(/^0$/),
        started: false,
      });
      expect(run.status).not.toBe(0);
    } finally {
      rmSync(bin, { recursive: true, force: true });
    }
  });

  test("a person's telemetry opt-out survives the stripped dev environment", () => {
    const { env } = localDevInvocation({
      env: { ALCHEMY_TELEMETRY_DISABLED: "1", PATH: "/usr/bin" },
    });
    expect(Boolean(env.ALCHEMY_TELEMETRY_DISABLED || env.DO_NOT_TRACK || env.NO_TRACK)).toBe(true);
  });
});

describe("the built Worker has no local identity (decision 0003, section 1)", () => {
  const appRequire = createRequire(join(root, "apps/web/package.json"));

  /** Builds apps/web/worker/index.ts with Vite under the given NODE_ENV; returns the bundle text. */
  async function buildWorker(nodeEnv) {
    const vite = await import(appRequire.resolve("vite"));
    const outDir = mkdtempSync(join(tmpdir(), "built-worker-"));
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = nodeEnv;
    try {
      await vite.build({
        root: join(root, "apps/web"),
        configFile: false,
        logLevel: "silent",
        build: {
          ssr: "worker/index.ts",
          outDir,
          minify: false,
          write: true,
          // Workers load compiled Wasm as a separate module. Keep every JS import in this probe.
          rolldownOptions: { external: /\.wasm$/ },
        },
        ssr: { noExternal: true, target: "webworker" },
      });
      return readdirSync(outDir)
        .filter((name) => name.endsWith(".js") || name.endsWith(".mjs"))
        .map((name) => readFileSync(join(outDir, name), "utf8"))
        .join("\n");
    } finally {
      process.env.NODE_ENV = before;
      rmSync(outDir, { recursive: true, force: true });
    }
  }

  test("a production build passes allowLocalIdentity false", async () => {
    const bundle = await buildWorker("production");
    expect(bundle).toMatch(/allowLocalIdentity:\s*(?:false|!1)/);
    expect(bundle).not.toMatch(/allowLocalIdentity:\s*(?:true|!0)/);
  });

  test("control: the same check sees a development build", async () => {
    const bundle = await buildWorker("development");
    expect(bundle).toMatch(/allowLocalIdentity:\s*(?:true|!0)/);
  });
});
