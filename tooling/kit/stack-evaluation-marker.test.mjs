// A real plan or deploy can never be taken for a checker evaluation, and the deploy credential is
// never an app secret. No account, no network.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { resolveAppSecret } from "../../packages/app-worker/src/app-secret.mjs";
import { main as infraMain } from "./infra.mjs";
import { localDevInvocation } from "./local-dev.mjs";
import { main as bootstrap } from "./state-bootstrap.mjs";
import { alchemyInvocation, baselineCheckRefusal, confirmStoreCurrent } from "./state-store.mjs";

const STACK_MODE = new URL("../../packages/app-worker/src/stack-mode.mjs", import.meta.url).href;
const REGISTER = new URL(
  "../../packages/baseline-check/src/stack-evaluator/register.mjs",
  import.meta.url,
).href;
const root = fileURLToPath(new URL("../../", import.meta.url));

/** isEvaluation as a plain Node process (no recorder hooks, as under a real `alchemy` run) sees it. */
function isEvaluationIn(env, withRecorder = false) {
  const run = spawnSync(
    process.execPath,
    [
      ...(withRecorder ? ["--import", REGISTER] : []),
      "--input-type=module",
      "-e",
      `const m = await import(${JSON.stringify(STACK_MODE)}); process.stdout.write(String(m.loadedMode.isEvaluation));`,
    ],
    {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    },
  );
  return run.stdout.trim();
}

describe("a real plan or deploy can never be taken for a checker evaluation", () => {
  test("control: no BASELINE_CHECK_STACK_FILE, not an evaluation", () => {
    expect(isEvaluationIn({})).toBe("false");
  });

  test("an empty BASELINE_CHECK_STACK_FILE in the shell, without the recorder, is not an evaluation", () => {
    expect(isEvaluationIn({ BASELINE_CHECK_STACK_FILE: "" })).toBe("false");
  });

  test("a leftover BASELINE_CHECK_STACK_FILE in the shell, without the recorder, is not an evaluation", () => {
    expect(isEvaluationIn({ BASELINE_CHECK_STACK_FILE: "/tmp/alchemy.run.ts" })).toBe("false");
  });

  test("the Alchemy child of plan, read and deploy never carries BASELINE_CHECK_* from the caller", async () => {
    const env = {
      BASELINE_CHECK_STACK_FILE: "/tmp/alchemy.run.ts",
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
    };
    expect(alchemyInvocation("plan", { env }).env.BASELINE_CHECK_STACK_FILE).toBeUndefined();
    const stateStore = { backend: "local" };
    const token = await confirmStoreCurrent({
      reader: { get: async () => ({ status: 404, ok: false, body: {} }) },
      accountId: env.CLOUDFLARE_ACCOUNT_ID,
      stateStore,
      expectedVersion: 1,
    });
    expect(
      alchemyInvocation("deploy", { env, stateStore, storeChecked: token }).env
        .BASELINE_CHECK_STACK_FILE,
    ).toBeUndefined();
  });
});

describe("resolveAppSecret on a real run", () => {
  const real = { isEvaluation: false, isLocalDev: false };

  test("control: a set value is returned as is", () => {
    expect(resolveAppSecret("APP_API_KEY", { ...real, read: () => "sentinel-value-9i" })).toBe(
      "sentinel-value-9i",
    );
  });

  test.each([undefined, "", " ", "\t\n", " "])(
    "the value %j refuses and the message carries only the name",
    (value) => {
      let message = "";
      try {
        resolveAppSecret("APP_API_KEY", { ...real, read: () => value });
      } catch (error) {
        message = error.message;
      }
      expect(message).toContain("APP_API_KEY");
      expect(message).toContain("Nothing was uploaded");
    },
  );

  test("under alchemy dev a set value is used, not the placeholder", () => {
    expect(
      resolveAppSecret("APP_API_KEY", {
        isEvaluation: false,
        isLocalDev: true,
        read: () => "sentinel-value-9i",
      }),
    ).toBe("sentinel-value-9i");
  });

  test("a deploy credential name is refused as an app secret, so the deploy token is never bound to the Worker", () => {
    for (const name of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "ALCHEMY_STATE_TOKEN"]) {
      expect(() => resolveAppSecret(name, { ...real, read: () => "deploy-credential" })).toThrow();
    }
  });
});

describe("the evaluator, and only the evaluator, is an evaluation", () => {
  test("a process started with the recorder hook is an evaluation", () => {
    // The hook's mark and the child's variable, as the evaluator child has them.
    expect(isEvaluationIn({ BASELINE_CHECK_STACK_FILE: join(root, "alchemy.run.ts") }, true)).toBe(
      "true",
    );
  });

  test("the variable alone, without the recorder hook, is not an evaluation", () => {
    expect(isEvaluationIn({ BASELINE_CHECK_STACK_FILE: "/x/alchemy.run.ts" })).toBe("false");
  });
});

describe("the global mark alone is not an evaluation", () => {
  test("the mark set with no BASELINE_CHECK_STACK_FILE in the environment gives false", () => {
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `globalThis[Symbol.for("secretcity.baseline-check.evaluating")] = true;
const m = await import(${JSON.stringify(STACK_MODE)});
process.stdout.write(String(m.loadedMode.isEvaluation));`,
      ],
      { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } },
    );
    expect(run.stdout.trim()).toBe("false");
  });
});

describe("commands that run a real plan or deploy refuse a leftover BASELINE_CHECK_* variable", () => {
  test("baselineCheckRefusal names the variables, never a value, and is empty without them", () => {
    expect(baselineCheckRefusal({ PATH: "/bin" })).toBe("");
    const sentence = baselineCheckRefusal({ BASELINE_CHECK_STACK_FILE: "secret-looking-value" });
    expect(sentence).toContain("BASELINE_CHECK_STACK_FILE");
    expect(sentence).not.toContain("secret-looking-value");
  });

  test("the guarded plan command stops before it reads any credential (deploy.mjs no longer applies)", () => {
    const run = spawnSync(process.execPath, ["tooling/kit/infra.mjs", "plan"], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, BASELINE_CHECK_STAGES: "[]" },
    });
    expect(run.status).toBe(3);
    expect(run.stderr).toContain("BASELINE_CHECK_STAGES");
    expect(run.stderr).toContain("baseline checker");
  });

  test("plan, drift, apply and state-export refuse it before any .env is read", async () => {
    const dir = mkdtempSync(join(tmpdir(), "marker-env-"));
    try {
      writeFileSync(join(dir, ".env"), "CLOUDFLARE_API_TOKEN=token-must-not-be-read-r11\n");
      for (const command of ["plan", "drift", "apply", "state-export"]) {
        let envRead = false;
        const lines = [];
        const saved = console.error;
        console.error = (line) => lines.push(line);
        let code;
        try {
          code = await infraMain({
            argv: command === "apply" ? [command, "ABCD-1234-EFGH"] : [command],
            env: { PATH: "/usr/bin", BASELINE_CHECK_STAGES: "[]" },
            base: `${dir}/`,
            overrides: {
              readText: (path) => {
                envRead = true;
                return path.endsWith(".env") ? "CLOUDFLARE_API_TOKEN=x\n" : undefined;
              },
            },
          });
        } finally {
          console.error = saved;
        }
        expect(code, command).toBe(3);
        expect(lines.join("\n"), command).toContain("BASELINE_CHECK_STAGES");
        expect(envRead, `${command} read a file`).toBe(false);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the state bootstrap stops the same way", async () => {
    const errors = [];
    const code = await bootstrap({
      env: { BASELINE_CHECK_STACK_FILE: "/x" },
      isInteractive: true,
      err: (line) => errors.push(line),
      out: () => {},
    });
    expect(code).toBe(1);
    expect(errors.join("\n")).toContain("BASELINE_CHECK_STACK_FILE");
  });

  test("local dev strips every BASELINE_CHECK_* variable", () => {
    const { env } = localDevInvocation({ env: { BASELINE_CHECK_STACK_FILE: "/x", PATH: "/bin" } });
    expect(env.BASELINE_CHECK_STACK_FILE).toBeUndefined();
    expect(env.PATH).toBe("/bin");
  });
});

describe("resolveAppSecret names the reason when a tooling name is refused", () => {
  test.each(["CLOUDFLARE_API_TOKEN", "ALCHEMY_STATE_TOKEN", "BASELINE_CHECK_STACK_FILE"])(
    "%s is refused, even during an evaluation",
    (name) => {
      for (const isEvaluation of [true, false]) {
        expect(() =>
          resolveAppSecret(name, { isEvaluation, isLocalDev: false, read: () => "x" }),
        ).toThrow(/must never be bound into the Worker/);
      }
    },
  );
});
