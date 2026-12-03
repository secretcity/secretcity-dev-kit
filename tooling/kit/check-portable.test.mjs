import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vite-plus/test";
import { findPortabilityViolations } from "./check-portable.mjs";

const roots = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

/** Writes `packages/<folder>/<path>` files into a fresh temp repository and returns its root. */
function layout(files) {
  const root = mkdtempSync(join(tmpdir(), "portable-"));
  roots.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  return root;
}

const appWorkerManifest = JSON.stringify({
  name: "@secretcity/app-worker",
  dependencies: { jose: "catalog:" },
  devDependencies: { "@cloudflare/workers-types": "catalog:", "@types/node": "catalog:" },
});
const appWorkerFiles = {
  "packages/app-worker/package.json": appWorkerManifest,
  "packages/app-worker/src/index.ts": 'import { jwtVerify } from "jose";\nexport { jwtVerify };\n',
};

test("the kit's own baseline packages are portable", () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  expect(findPortabilityViolations(root)).toEqual([]);
});

test("a self-contained package passes", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/tsconfig.json": `{
      // comments and trailing commas are allowed
      "compilerOptions": { "types": ["@cloudflare/workers-types", "node"], },
      "include": ["src/**/*.ts"],
    }`,
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([]);
});

test("the old app-worker tsconfig, which included kit-relative files, fails", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/tsconfig.json": JSON.stringify({
      compilerOptions: { types: ["node"] },
      include: [
        "src/**/*.ts",
        "../../worker-configuration.d.ts",
        "../../apps/web/worker/vite-env.d.ts",
      ],
    }),
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([
    'packages/app-worker/tsconfig.json: "../../worker-configuration.d.ts" points outside the package folder',
    'packages/app-worker/tsconfig.json: "../../apps/web/worker/vite-env.d.ts" points outside the package folder',
  ]);
});

test("references, extends, relative imports and URL reads outside the package fail", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/tsconfig.json": JSON.stringify({
      extends: "../../tsconfig.base.json",
      references: [{ path: "../ui" }],
    }),
    "packages/app-worker/src/leak.ts": 'import { x } from "../../ui/src/x.ts";\nexport { x };\n',
    "packages/app-worker/src/leak.test.ts":
      'const doc = new URL("../../../docs/kumo.md", import.meta.url);\nexport { doc };\n',
  });
  expect(findPortabilityViolations(root, ["app-worker"]).sort()).toEqual([
    'packages/app-worker/src/leak.test.ts: "../../../docs/kumo.md" resolves outside the package folder',
    'packages/app-worker/src/leak.ts: "../../ui/src/x.ts" resolves outside the package folder',
    'packages/app-worker/tsconfig.json: "../../tsconfig.base.json" points outside the package folder',
    'packages/app-worker/tsconfig.json: "../ui" points outside the package folder',
  ]);
});

test("undeclared types, undeclared imports and non-catalog dependency specs fail", () => {
  const root = layout({
    "packages/app-worker/package.json": JSON.stringify({
      name: "@secretcity/app-worker",
      dependencies: { jose: "^6.0.0", "@secretcity/ui": "workspace:*" },
    }),
    "packages/ui/package.json": JSON.stringify({ name: "@secretcity/ui" }),
    "packages/app-worker/tsconfig.json": JSON.stringify({
      compilerOptions: { types: ["@cloudflare/workers-types"] },
    }),
    "packages/app-worker/src/index.ts": 'import { z } from "zod";\nexport { z };\n',
  });
  expect(findPortabilityViolations(root, ["app-worker", "ui"])).toEqual([
    'packages/app-worker/package.json: dependencies.jose is "^6.0.0"; use "catalog:" or "workspace:*" for a baseline package',
    'packages/app-worker/tsconfig.json: types entry "@cloudflare/workers-types" is not declared in package.json',
    'packages/app-worker/src/index.ts: imports "zod", which package.json does not declare',
  ]);
});
