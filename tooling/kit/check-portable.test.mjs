import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
      include: ["src/**/*.ts", "../../tsconfig.base.json", "../../apps/web/worker/vite-env.d.ts"],
    }),
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([
    'packages/app-worker/tsconfig.json: "../../tsconfig.base.json" points outside the package folder',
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
  expect(
    findPortabilityViolations(root, ["app-worker"]).sort((a, b) => a.localeCompare(b, "en")),
  ).toEqual([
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

test("checks literal imports in expressions, type queries and the recorder generator", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/src/check.ts": [
      'const real = await import("@alchemy.run/cloudflare");',
      'type Service = import("contracts/service").Service;',
      'export const reader = () => require("driver/io");',
      'import legacy = require("legacy");',
      'export { name } from "tools";',
      'const fixtures = import.meta.resolve("@secretcity/app-worker-fixture/package.json");',
      'const helper = require.resolve("helper");',
      "export const lazy = () => import(`parser`);",
    ].join("\n"),
    "packages/app-worker/src/generate.mjs": 'export const real = () => import("provider");',
  });
  const messages = findPortabilityViolations(root, ["app-worker"]);
  for (const dependency of [
    "@alchemy.run/cloudflare",
    "contracts/service",
    "driver/io",
    "legacy",
    "tools",
    "parser",
    "provider",
    "helper",
    "@secretcity/app-worker-fixture/package.json",
  ]) {
    expect(
      messages.some((message) => message.includes(`imports "${dependency}"`)),
      dependency,
    ).toBe(true);
  }
  expect(messages).toHaveLength(9);
});

test("checks real requests inside template expressions and ignores source examples", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/src/fixture.ts": [
      "const example = `",
      'import { example } from "mock";',
      'const link = new URL("../../outside.txt", import.meta.url);',
      "`;",
      "/*",
      'export * from "mock";',
      "*/",
      'const fromCode = `answer ${await import("actual")}`;',
      'const builtin = require("node:fs");',
      'const declared = await import("jose/subpath");',
    ].join("\n"),
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([
    'packages/app-worker/src/fixture.ts: imports "actual", which package.json does not declare',
  ]);
});

test("resolves paths in typed imports, re-exports and module-relative URLs", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/src/page.tsx": [
      "const el = <span>Example</span>;",
      'type Model = import("../../types/model").Model;',
      'export * from "../../other/entry";',
      "const ref = new URL(`../../data.json`, import.meta.url);",
    ].join("\n"),
  });
  expect(
    findPortabilityViolations(root, ["app-worker"]).sort((a, b) => a.localeCompare(b, "en")),
  ).toEqual(
    ["../../data.json", "../../other/entry", "../../types/model"].map(
      (path) => `packages/app-worker/src/page.tsx: "${path}" resolves outside the package folder`,
    ),
  );
});

test("does not report an unparseable file as portable", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/src/truncated.ts": "const partial = import(",
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([
    expect.stringContaining("packages/app-worker/src/truncated.ts: could not parse"),
  ]);
});

test("checks module-relative resource paths even without a leading dot", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/src/paths.mjs": [
      'const asset = new URL("assets/../../../other/file", import.meta.url);',
      'const local = new URL("../..assets/data.json", import.meta.url);',
      'const example = new URL("https://example.invalid/a", import.meta.url);',
      'const ordinary = other.resolve("not-a-dependency");',
    ].join("\n"),
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([
    'packages/app-worker/src/paths.mjs: "assets/../../../other/file" resolves outside the package folder',
  ]);
});

test("distinguishes CommonJS loaders from parameters and local functions", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/src/load.cjs": [
      'module.require("fixture-driver");',
      'module?.require("optional-driver");',
      'require?.("optional-loader");',
      "function validate(require, module) {",
      '  require("a name is required");',
      '  module.require("not a module");',
      "}",
      "function nested() {",
      '  require.resolve("key");',
      "  const require = { resolve: (key) => key };",
      "}",
      'require.resolve("outer");',
    ].join("\n"),
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([
    'packages/app-worker/src/load.cjs: imports "fixture-driver", which package.json does not declare',
    'packages/app-worker/src/load.cjs: imports "optional-driver", which package.json does not declare',
    'packages/app-worker/src/load.cjs: imports "optional-loader", which package.json does not declare',
    'packages/app-worker/src/load.cjs: imports "outer", which package.json does not declare',
  ]);
});

test("follows a Node loader created in an ES module", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/src/load.mts": [
      'import { createRequire as makeLoader } from "node:module";',
      "const load = makeLoader(import.meta.url);",
      'const driver = load("local-driver");',
      'const path = load.resolve("adapters/foo");',
      'const internals = makeLoader(import.meta.url)("addons");',
    ].join("\n"),
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([
    'packages/app-worker/src/load.mts: imports "local-driver", which package.json does not declare',
    'packages/app-worker/src/load.mts: imports "adapters/foo", which package.json does not declare',
    'packages/app-worker/src/load.mts: imports "addons", which package.json does not declare',
  ]);
});

test("rejects absolute and file references outside the package without treating web URLs as files", () => {
  const root = layout({
    ...appWorkerFiles,
    "packages/app-worker/src/external.js": [
      'import "/shared/config.js";',
      'const url = new URL("file:///tmp/assets.css", import.meta.url);',
      'const escape = new URL("../%2e%2e/file", import.meta.url);',
      'const sql = new URL("file:///shared/migrations.sql");',
      'import("C:/shared/config.js");',
      'const web = new URL("https://example.invalid/other", import.meta.url);',
      'function make(URL) { return new URL("../../not-a-url", import.meta.url); }',
    ].join("\n"),
    "packages/app-worker/src/style.css": '@import "/shared/base.css";',
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual(
    [
      "/shared/config.js",
      "file:///tmp/assets.css",
      "../%2e%2e/file",
      "file:///shared/migrations.sql",
      "C:/shared/config.js",
    ].map(
      (path) =>
        `packages/app-worker/src/external.js: "${path}" resolves outside the package folder`,
    ),
  );
});

test.each([
  ["index.cjs", "if (module.parent) return;"],
  ["controller.ts", "@sealed export class Controller {}"],
  ["injected.ts", "class Service { constructor(@inject input: string) {} }"],
])("checks requests in %s without rejecting valid syntax", (name, source) => {
  const file = `packages/app-worker/src/${name}`;
  const root = layout({
    ...appWorkerFiles,
    [file]: `${source}\nrequire("jose");`,
  });
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([]);

  writeFileSync(join(root, file), `${source}\nrequire("missing");`);
  expect(findPortabilityViolations(root, ["app-worker"])).toEqual([
    `${file}: imports "missing", which package.json does not declare`,
  ]);
});

test("a vendored checker finds fixture migrations through its installed Worker", () => {
  const packages = fileURLToPath(new URL("../../packages/", import.meta.url));
  const checker = join(packages, "baseline-check");
  const manifest = readFileSync(join(checker, "package.json"), "utf8");
  const root = layout({
    "package.json": manifest,
    "src/fixture-project.ts": readFileSync(join(checker, "src/fixture-project.ts")),
    "fixtures/passing-web/apps/web/index.txt": "web",
    "fixtures/passing-service/apps/ingest/index.txt": "service",
    "node_modules/@secretcity/app-worker/package.json": readFileSync(
      join(packages, "app-worker/package.json"),
    ),
    "node_modules/@secretcity/app-worker/migrations/sample.sql": "SELECT 1;",
  });

  // A fresh Node process must resolve against this copy, with no sibling checkout.
  const probe = `
    import { createFixtureProject } from "./src/fixture-project.ts";
    import { readFileSync } from "node:fs";
    import { join } from "node:path";
    for (const kind of ["passing-web", "passing-service"]) {
      const project = createFixtureProject(kind);
      try {
        const source = join(project.root, "packages/app-worker/migrations/sample.sql");
        console.log(readFileSync(source, "utf8"));
      } finally {
        project.dispose();
      }
    }
  `;
  const result = execFileSync(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: root,
    env: { TMPDIR: root, TEMP: root, TMP: root },
    encoding: "utf8",
  });
  expect(result.trim().split(/\r?\n/)).toEqual(["SELECT 1;", "SELECT 1;"]);
  expect(JSON.parse(manifest).devDependencies["@secretcity/app-worker"]).toBe("workspace:*");
});
