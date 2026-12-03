// Review probes, round 7 (pull request 9 at ff8082b). Inside the kit, with the kit's own
// alchemy.run.ts: infra/app.ts written the way the kit's docs say (a secret as a `Redacted` value
// read from the deployer's environment, docs/first-deploy.md and skills/add-resource) must evaluate.
// A failing test is a finding in the review report.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const appFile = readFileSync(join(root, "infra/app.ts"), "utf8");

function evaluateWithApp(header, body) {
  const folder = mkdtempSync(join(root, ".stack-round7-"));
  try {
    mkdirSync(join(folder, "infra"));
    copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
    copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
    writeFileSync(
      join(folder, "infra/app.ts"),
      `${header}\n${appFile.replace(
        /^export default[\s\S]*$/m,
        `export default (context) => Effect.gen(function* () {\n${body}\n});\n`,
      )}`,
    );
    return evaluateStack(join(folder, "alchemy.run.ts"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe("a secret declared in infra/app.ts the way the docs say", () => {
  test("a Redacted from Config.Redacted (with a default) evaluates", () => {
    const result = evaluateWithApp(
      'import * as Config from "effect/Config";\nimport * as Redacted from "effect/Redacted";',
      '  const apiKey = yield* Effect.orDie(Config.Redacted("APP_API_KEY").pipe(Config.withDefault(Redacted.make(""))));\n  return { env: { API_KEY: apiKey } };',
    );
    expect(result.ok, JSON.stringify(result).slice(0, 400)).toBe(true);
  });

  test("control: the same infra/app.ts with a plain text value evaluates", () => {
    const result = evaluateWithApp(
      "",
      '  return { env: { API_KEY: process.env.APP_API_KEY ?? "" } };',
    );
    expect(result.ok, JSON.stringify(result).slice(0, 400)).toBe(true);
  });
});
