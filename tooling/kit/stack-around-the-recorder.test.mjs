// Inside the kit, where the real @alchemy.run/cloudflare and its subpaths resolve: resources
// infra/app.ts makes without the recorder (a subpath, require, import()) must be seen or fail
// closed, and a value the recorder cannot classify must be a refusal that names it.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vite-plus/test";
import { evaluateStack } from "../../packages/baseline-check/src/worker-config.ts";
import { stackTestRoot } from "./stack-test-root.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const appFile = readFileSync(join(root, "tooling/kit/fixtures/infra-app.ts.txt"), "utf8");

function evaluateWithApp(header, body) {
  const folder = mkdtempSync(join(stackTestRoot(root), "stack-around-"));
  try {
    mkdirSync(join(folder, "infra"));
    writeFileSync(join(folder, "infra/context.ts"), readFileSync(join(root, "infra/context.ts")));
    copyFileSync(join(root, "alchemy.run.ts"), join(folder, "alchemy.run.ts"));
    copyFileSync(join(root, "service.yaml"), join(folder, "service.yaml"));
    writeFileSync(
      join(folder, "infra/app.ts"),
      `import * as Cloudflare from "@alchemy.run/cloudflare";\n${header}\n${appFile.replace(
        /^export default[\s\S]*$/m,
        `export default (context) => Effect.gen(function* () {\n${body}\n});\n`,
      )}`,
    );
    return evaluateStack(join(folder, "alchemy.run.ts"));
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Seen in the Preview, or the evaluation failed closed. */
const seenOrRefused = (result, name) =>
  result.ok === false || JSON.stringify(result.preview).includes(name);

describe("real Alchemy resources reached around the recorder", () => {
  test("a subpath bucket bound without being yielded", () => {
    const result = evaluateWithApp(
      'import * as R2Direct from "@alchemy.run/cloudflare/R2";',
      '  return { env: { CACHE: R2Direct.Bucket("Cache", { name: "probe-fixed-cache" }) } };',
    );
    expect(seenOrRefused(result, "probe-fixed-cache"), JSON.stringify(result).slice(0, 400)).toBe(
      true,
    );
  });

  test("the real package through require(), yielded", () => {
    const result = evaluateWithApp(
      'import { createRequire } from "node:module";',
      '  const Real = createRequire(import.meta.url)("@alchemy.run/cloudflare");\n  yield* Real.R2.Bucket("Cache", { name: "probe-fixed-cache" });\n  return { env: {} };',
    );
    expect(seenOrRefused(result, "probe-fixed-cache"), JSON.stringify(result).slice(0, 400)).toBe(
      true,
    );
  });

  test("the real package through require(), bound", () => {
    const result = evaluateWithApp(
      'import { createRequire } from "node:module";',
      '  const Real = createRequire(import.meta.url)("@alchemy.run/cloudflare");\n  return { env: { CACHE: Real.R2.Bucket("Cache", { name: "probe-fixed-cache" }) } };',
    );
    expect(seenOrRefused(result, "probe-fixed-cache"), JSON.stringify(result).slice(0, 400)).toBe(
      true,
    );
  });

  test("a real Worker from a subpath reached through import() inside the program", () => {
    const result = evaluateWithApp(
      "",
      '  const Real = yield* Effect.promise(() => import("@alchemy.run/cloudflare/Workers"));\n  yield* Real.Worker("Jobs", { name: "probe-jobs", main: "worker/index.ts" });\n  return { env: {} };',
    );
    expect(seenOrRefused(result, "probe-jobs"), JSON.stringify(result).slice(0, 400)).toBe(true);
  });
});

describe("values real Alchemy binds by marker, not by `type`", () => {
  test("a production D1 by id, with an Alchemy `Type` and a `type` of no meaning, is refused naming it", () => {
    const result = evaluateWithApp(
      "",
      '  return { env: { PRODDB: { type: "note", Type: "Cloudflare.D1Database", databaseId: "11111111-2222-3333-4444-555555555555" } } };',
    );
    expect(result.ok, JSON.stringify(result).slice(0, 400)).toBe(false);
    expect(result.error).toContain("PRODDB");
  });
});
