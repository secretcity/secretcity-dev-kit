// Inside the kit, with the kit's own alchemy.run.ts: infra/app.ts written the way the docs say (a
// secret bound with `context.secret`, docs/first-deploy.md) must evaluate with the variable unset.
// The test reads the snippet out of the docs, so the docs and the test cannot drift apart.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";
import { stackTestRoot } from "./stack-test-root.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const appFile = readFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), "utf8");

function evaluateWithApp(header, body, wholeDefaultExport) {
  const folder = mkdtempSync(join(stackTestRoot(root), "stack-secret-"));
  try {
    mkdirSync(join(folder, "infra"));
    writeFileSync(join(folder, "infra/context.ts"), readFileSync(join(root, "infra/context.ts")));
    copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
    copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
    writeFileSync(
      join(folder, "infra/app.ts"),
      `${header}\n${appFile.replace(
        /^export default[\s\S]*$/m,
        wholeDefaultExport ??
          `export default (context) => Effect.gen(function* () {\n${body}\n});\n`,
      )}`,
    );
    return evaluateStack(join(folder, "alchemy.run.ts"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** The first `ts` code block of the "Secrets, if the app has any" section of docs/first-deploy.md. */
function documentedSecretSnippet() {
  const doc = readFileSync(join(root, "docs/first-deploy.md"), "utf8");
  const section = doc.slice(doc.indexOf("## Secrets, if the app has any"));
  const match = /```ts\n([\s\S]*?)```/.exec(section);
  if (match === null)
    throw new Error("docs/first-deploy.md has no ts snippet in its secrets section");
  return match[1];
}

describe("a secret declared in infra/app.ts the way docs/first-deploy.md says", () => {
  test("the documented snippet evaluates with the variable unset", () => {
    delete process.env.APP_API_KEY;
    const snippet = documentedSecretSnippet();
    expect(snippet).toContain('context.secret("APP_API_KEY")');
    // The snippet is a whole `export default function appInfra(context)`: use it as written.
    const result = evaluateWithApp("", "", snippet);
    expect(result.ok, JSON.stringify(result).slice(0, 400)).toBe(true);
    expect(JSON.stringify(result)).not.toContain("baseline-check-evaluation");
    // API_KEY is a secret of production, and not one of its plain variables.
    expect(result.production.secrets).toContain("API_KEY");
    expect(Object.keys(result.production.vars ?? {})).not.toContain("API_KEY");
  });

  test('control: a plain Config.String(...).withDefault("") read keeps its behaviour', () => {
    const result = evaluateWithApp(
      'import * as Config from "effect/Config";',
      '  const value = yield* Effect.orDie(Config.String("APP_SOME_SETTING").pipe(Config.withDefault("fallback")));\n  return { env: { SETTING: value } };',
    );
    expect(result.ok, JSON.stringify(result).slice(0, 400)).toBe(true);
    expect(JSON.stringify(result)).toContain("fallback");
  });
});
