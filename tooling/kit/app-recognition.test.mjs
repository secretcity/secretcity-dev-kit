// Review probes, round 11 of #9 (A2). Each test should fail if the round 11 change is wrong.
// No account, no network, no credential: names only, temporary folders under the kit root.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { listTemplateFiles } from "../../packages/create-app/src/template-files.ts";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { resolveAppSecret } from "../../packages/app-worker/src/app-secret.mjs";
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";
import { fixtureDrift } from "./sync-create-app-template.mjs";
import { inKit } from "./upgrade-fixture.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURE = "tooling/kit/fixtures/infra-app.ts.txt";
const never = () => {
  throw new Error("read must not be called for a refused name");
};

describe("probe 1: deploy-credential names are refused in any case", () => {
  test.each([
    "cloudflare_api_token",
    "Cloudflare_Account_Id",
    "cLoUdFlArE_API_TOKEN",
    "alchemy_password",
    "Alchemy_State_Token",
    "baseline_check_stack_file",
  ])("%s is refused before any read, on a real run and in an evaluation", (name) => {
    for (const mode of [
      { isEvaluation: false, isLocalDev: false },
      { isEvaluation: true, isLocalDev: false },
      { isEvaluation: false, isLocalDev: true },
    ]) {
      expect(() => resolveAppSecret(name, { ...mode, read: never })).toThrow(
        /cannot be an app secret/,
      );
    }
  });

  test.each(["APP_CLOUDFLARE_TOKEN", "MY_ALCHEMY_KEY", "CLOUDFLAREX"])(
    "control: %s (prefix not at the start, or no underscore) is an ordinary name",
    (name) => {
      expect(
        resolveAppSecret(name, { isEvaluation: false, isLocalDev: false, read: () => "v" }),
      ).toBe("v");
    },
  );
});

describe("probe 2: fixtureDrift", () => {
  function kitLike({ app, fixture, kitApp }) {
    const folder = mkdtempSync(join(root, ".probe-fixture-"));
    mkdirSync(join(folder, "infra"));
    writeFileSync(join(folder, "infra/app.ts"), app);
    if (fixture !== undefined) {
      mkdirSync(join(folder, "tooling/kit/fixtures"), { recursive: true });
      writeFileSync(join(folder, FIXTURE), fixture);
    }
    if (kitApp) writeFileSync(join(folder, "kit-app.json"), "{}");
    return folder;
  }

  test("in the kit, a fixture that differs from infra/app.ts is drift", () => {
    const folder = kitLike({ app: "export default 1;\n", fixture: "export default 2;\n" });
    try {
      expect(fixtureDrift(folder)).toEqual([`changed  ${FIXTURE}`]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("in the kit, a missing fixture is drift", () => {
    const folder = kitLike({ app: "export default 1;\n" });
    try {
      expect(fixtureDrift(folder)).toEqual([`changed  ${FIXTURE}`]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("in the kit, a fixture that differs by one trailing byte is drift", () => {
    const folder = kitLike({ app: "export default 1;\n", fixture: "export default 1;\n\n" });
    try {
      expect(fixtureDrift(folder)).not.toEqual([]);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  // An app edits infra/app.ts and has kit-app.json, so this holds in the kit only.
  test.skipIf(!inKit)(
    "the kit itself has no drift: the fixture is byte-identical to infra/app.ts",
    () => {
      expect(existsSync(join(root, "kit-app.json"))).toBe(false);
      expect(readFileSync(join(root, FIXTURE))).toEqual(readFileSync(join(root, "infra/app.ts")));
    },
  );
});

function copyTemplateInputs(from, to) {
  mkdirSync(to, { recursive: true });
  for (const file of listTemplateFiles(from)) {
    const target = join(to, file);
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(from, file), target);
  }
}

/** A copy of what sync-create-app-template.mjs reads, in the system temporary folder: a folder in the kit root raced the snapshot test. */
function syncCopy({ kitApp, copierAnswers }) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "probe-sync-")));
  // (realpath: on macOS the temporary folder is a link, and the script compares its own path with argv)
  // The script imports `yaml`; Node finds it through this link to the kit's packages.
  symlinkSync(join(root, "node_modules"), join(folder, "node_modules"));
  for (const input of ["apps/web", "migrations"]) {
    copyTemplateInputs(join(root, input), join(folder, input));
  }
  mkdirSync(join(folder, "infra"));
  mkdirSync(join(folder, "tooling/kit/fixtures"), { recursive: true });
  mkdirSync(join(folder, "packages/create-app/src"), { recursive: true });
  for (const file of [
    "alchemy.run.ts",
    "service.yaml",
    "infra/context.ts",
    "infra/app.ts",
    "tooling/kit/local-dev.mjs",
    "tooling/kit/dev.mjs",
    "tooling/kit/sync-create-app-template.mjs",
    "packages/create-app/src/template-files.ts",
    FIXTURE,
  ]) {
    copyFileSync(join(root, file), join(folder, file));
  }
  if (kitApp) writeFileSync(join(folder, "kit-app.json"), "{}");
  if (copierAnswers) writeFileSync(join(folder, ".copier-answers.yml"), "_commit: v0\n");
  // The person's edit, as docs/first-deploy.md shows it.
  writeFileSync(
    join(folder, "infra/app.ts"),
    `${readFileSync(join(root, "infra/app.ts"), "utf8")}\n// the app's own edit: APP_PROBE_R11\n`,
  );
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [join(folder, "tooling/kit/sync-create-app-template.mjs"), ...args],
      {
        cwd: folder,
        encoding: "utf8",
      },
    );
  return { folder, run };
}

describe("probe 3: create-app:sync-template never copies an app's infra/app.ts into kit files", () => {
  test("sync excludes local inputs and check detects stale copies", () => {
    const { folder, run } = syncCopy({ kitApp: true });
    try {
      const template = join(folder, "packages/create-app/template/app");
      const web = join(folder, "apps/web");
      mkdirSync(join(web, ".vscode"), { recursive: true });
      mkdirSync(join(web, ".claude/worktrees/local"), { recursive: true });
      writeFileSync(join(web, ".vscode/launch.json"), "local fixture");
      writeFileSync(join(web, ".vscode/extensions.json"), "shared fixture");
      writeFileSync(join(web, ".claude/worktrees/local/note"), "local fixture");
      const probe = join(folder, "copied inputs");
      copyTemplateInputs(web, probe);
      writeFileSync(join(web, ".dev.vars.preview"), "local fixture");
      writeFileSync(join(folder, "migrations/.env.test"), "local fixture");
      const sync = run();
      expect(sync.status, sync.stderr).toBe(0);
      for (const dir of [probe, template]) {
        expect(existsSync(join(dir, ".vscode/launch.json"))).toBe(false);
        expect(existsSync(join(dir, ".claude/worktrees"))).toBe(false);
        expect(readFileSync(join(dir, ".vscode/extensions.json"), "utf8")).toBe("shared fixture");
      }
      expect(existsSync(join(template, ".dev.vars.preview"))).toBe(false);
      expect(existsSync(join(template, "migrations/.env.test"))).toBe(false);
      expect(run("--check").status).toBe(0);
      writeFileSync(join(template, ".env"), "older copy");
      const stale = run("--check");
      expect(stale.status).toBe(1);
      expect(stale.stderr).toContain("extra    .env");
      expect(stale.stderr).not.toContain("older copy");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("in an app (kit-app.json): the fixture and the template keep the shipped default", () => {
    const { folder, run } = syncCopy({ kitApp: true });
    try {
      const sync = run();
      expect(sync.status, sync.stderr).toBe(0);
      const shipped = readFileSync(join(root, FIXTURE), "utf8");
      expect(readFileSync(join(folder, FIXTURE), "utf8")).toBe(shipped);
      expect(
        readFileSync(join(folder, "packages/create-app/template/app/infra/app.ts"), "utf8"),
      ).toBe(shipped);
      const check = run("--check");
      expect(check.status, check.stderr).toBe(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("in the kit (no kit-app.json): the fixture follows infra/app.ts, and --check then passes", () => {
    const { folder, run } = syncCopy({ kitApp: false });
    try {
      expect(run("--check").status).toBe(1);
      expect(run().status).toBe(0);
      expect(readFileSync(join(folder, FIXTURE), "utf8")).toContain("APP_PROBE_R11");
      expect(run("--check").status).toBe(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  // EXPECTED TO FAIL on cd08655 (a low finding): a Copier copy before kit:init has no kit-app.json,
  // so sync-template treats it as the kit and writes the app's edit into the kit-owned fixture.
  test("a Copier copy before kit:init does not write the app's edit into the kit-owned fixture", () => {
    const { folder, run } = syncCopy({ kitApp: false, copierAnswers: true });
    try {
      run();
      expect(readFileSync(join(folder, FIXTURE), "utf8")).not.toContain("APP_PROBE_R11");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("probe 4: a real evaluation still records an app's bucket and secrets (item 4)", () => {
  test("two context.secret calls and an R2 bucket, the variables unset", () => {
    delete process.env.APP_API_KEY;
    delete process.env.APP_WEBHOOK_SECRET;
    const folder = mkdtempSync(join(root, ".probe-eval-"));
    try {
      mkdirSync(join(folder, "infra"));
      copyFileSync(join(root, "infra/context.ts"), join(folder, "infra/context.ts"));
      copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
      copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
      const shipped = readFileSync(join(root, FIXTURE), "utf8");
      writeFileSync(
        join(folder, "infra/app.ts"),
        `import * as Cloudflare from "@alchemy.run/cloudflare";\n${shipped.replace(
          /^export default[\s\S]*$/m,
          `export default function appInfra(context: AppInfraContext) {
  return Effect.gen(function* () {
    const uploads = yield* Cloudflare.R2.Bucket("Uploads");
    const apiKey = yield* context.secret("APP_API_KEY");
    const hook = yield* context.secret("APP_WEBHOOK_SECRET");
    return { env: { UPLOADS: uploads, API_KEY: apiKey, WEBHOOK_SECRET: hook } };
  });
}
`,
        )}`,
      );
      const result = evaluateStack(join(folder, "alchemy.run.ts"));
      expect(result.ok, JSON.stringify(result).slice(0, 400)).toBe(true);
      for (const stage of [result.production, result.preview, result.previewSecond]) {
        expect(stage.secrets).toEqual(expect.arrayContaining(["API_KEY", "WEBHOOK_SECRET"]));
        expect(JSON.stringify(stage)).toContain("UPLOADS");
      }
      expect(JSON.stringify(result)).not.toContain("baseline-check-evaluation");
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("an empty BASELINE_CHECK_STACK_FILE with no hook is not an evaluation", () => {
    const run = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `const m = await import(${JSON.stringify(join(root, "packages/app-worker/src/stack-mode.mjs"))});
process.stdout.write(String(m.loadedMode.isEvaluation));`,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: { PATH: process.env.PATH, BASELINE_CHECK_STACK_FILE: "" },
      },
    );
    expect(run.stdout.trim()).toBe("false");
  });
});
