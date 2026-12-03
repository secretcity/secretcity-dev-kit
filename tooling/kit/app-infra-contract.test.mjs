// infra/app.ts is the app's; the contract type it receives is the kit's (infra/context.ts). A later
// kit release that adds a context field must not break an app's edited infra/app.ts.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { fixtureDrift } from "./sync-create-app-template.mjs";
import { runBaselineCheck } from "../../packages/baseline-check/src/run-baseline-check.ts";
import { stackTestRoot } from "./stack-test-root.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));

describe("the shipped default of infra/app.ts", () => {
  test("the fixture the kit tests use is identical to infra/app.ts (in the kit; an app owns its file)", () => {
    expect(
      fixtureDrift(),
      "Run `vp run create-app:sync-template`: it copies infra/app.ts to the fixture.",
    ).toEqual([]);
  });
});

describe("the context contract is the kit's", () => {
  test("infra/app.ts imports the type and declares neither it nor the kit's binding names", () => {
    const app = readFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), "utf8");
    expect(app).toContain('import type { AppInfraContext } from "./context.ts"');
    expect(app).not.toMatch(/^export interface AppInfraContext/m);
    expect(app).not.toMatch(/^(?:export )?const KIT_BINDINGS/m);
    expect(readFileSync(join(root, "infra/context.ts"), "utf8")).toMatch(
      /^export const KIT_BINDINGS/m,
    );
  });

  test("a new optional context field type-checks against an app's edited infra/app.ts", () => {
    const folder = mkdtempSync(join(stackTestRoot(root), "stack-contract-"));
    try {
      copyFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), join(folder, "app.ts"));
      // An app that has edited its file: it reads the context and binds a secret.
      writeFileSync(
        join(folder, "app.ts"),
        readFileSync(join(folder, "app.ts"), "utf8").replace(
          /^export default[\s\S]*$/m,
          `export default function appInfra(context: AppInfraContext) {
  return Effect.gen(function* () {
    const apiKey = yield* context.secret("APP_API_KEY");
    return { env: { API_KEY: apiKey, STAGE: context.stage } };
  });
}
`,
        ),
      );
      // The kit's next release: the context type gains an optional field.
      writeFileSync(
        join(folder, "context.ts"),
        readFileSync(join(root, "infra/context.ts"), "utf8").replace(
          "  name(base: string): string;",
          "  name(base: string): string;\n  readonly region?: string;",
        ),
      );
      // What alchemy.run.ts does: build a context, with the new field, and call the app's function.
      writeFileSync(
        join(folder, "caller.ts"),
        `import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import appInfra from "./app.ts";
import type { AppInfraContext } from "./context.ts";
const context: AppInfraContext = {
  stage: "prod",
  isProduction: true,
  isLocal: false,
  name: (base) => base,
  region: "oc",
  secret: () => Effect.succeed(Redacted.make("x")),
};
export const program = appInfra(context);
`,
      );
      writeFileSync(
        join(folder, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            target: "ES2023",
            module: "ESNext",
            lib: ["ES2023"],
            types: [],
            skipLibCheck: true,
            moduleResolution: "Bundler",
            allowImportingTsExtensions: true,
            verbatimModuleSyntax: true,
            noEmit: true,
            strict: true,
          },
          files: ["caller.ts"],
        }),
      );
      const run = spawnSync(
        "vp",
        [
          "-C",
          join(root, "apps/web"),
          "exec",
          "tsc",
          "--noEmit",
          "-p",
          join(folder, "tsconfig.json"),
        ],
        {
          cwd: root,
          encoding: "utf8",
        },
      );
      expect(run.stdout + run.stderr).toBe("");
      expect(run.status).toBe(0);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });
});

describe("the sign-in warnings point at the real bindings", () => {
  test("BL-205 and BL-502 name the env line in alchemy.run.ts, not the kit's name list", () => {
    const lines = readFileSync(join(root, "alchemy.run.ts"), "utf8").split("\n");
    const lineOf = (text) => lines.findIndex((line) => line.includes(text)) + 1;
    const report = runBaselineCheck({ appDirectory: root });
    const at = (ruleId, needle) =>
      report.findings.filter((f) => f.ruleId === ruleId && f.message.includes(needle));
    const team = at("BL-502", "ACCESS_TEAM_DOMAIN");
    // In the kit these warnings exist; an app that has set up sign-in has none to point anywhere.
    if (!existsSync(join(root, "kit-app.json"))) expect(team.length).toBeGreaterThan(0);
    for (const finding of team) expect(finding.line).toBe(lineOf("ACCESS_TEAM_DOMAIN: "));
    const roles = at("BL-205", "APP_ROLES");
    if (!existsSync(join(root, "kit-app.json"))) expect(roles.length).toBeGreaterThan(0);
    for (const finding of roles) expect(finding.line).toBe(lineOf("APP_ROLES: "));
  });
});
