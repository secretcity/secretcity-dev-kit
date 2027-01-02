// Fails when a vendored baseline package depends on anything outside its own folder.
//   vp run baseline:portable
//
// Another monorepo vendors the five baseline packages verbatim by tag, so each
// package must type-check and test with only its own folder and its declared dependencies. The check
// is static: tsconfig paths and relative imports must resolve inside the package, dependency specs
// must be `workspace:*` (another baseline package) or `catalog:`, and every `types` entry and bare
// literal module request in JavaScript or TypeScript must be declared in the package's manifest.
// The parser reads code without executing it. Computed module names still need runtime tests.
import { builtinModules } from "node:module";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse } from "@babel/parser";
import babelTraverse from "@babel/traverse";

// Node loads Babel 7's CommonJS wrapper. Vitest unwraps it.
const traverse = babelTraverse.default ?? babelTraverse;

/** Folders under `packages/` that the baseline vendors. */
export const vendoredPackageFolders = [
  "ui",
  "app-worker",
  "baseline-check",
  "preview-verify",
  "create-app",
];

const sourceExtensions = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".css"];
// `template` holds a byte copy of the template app (packages/create-app); it is data the generator
// writes into other repositories, not code that runs in this package.
const skippedFolders = new Set(["node_modules", "fixtures", "template", "dist", ".cloudflare"]);
const nodeBuiltins = new Set(builtinModules);

/** Removes comments and trailing commas from JSONC text, leaving string contents untouched. */
function stripJsonc(text) {
  return text
    .replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (token) =>
      token.startsWith('"') ? token : "",
    )
    .replace(/"(?:[^"\\]|\\.)*"|,(\s*[}\]])/g, (token, closer) =>
      token.startsWith('"') ? token : closer,
    );
}

function readJson(path) {
  return JSON.parse(stripJsonc(readFileSync(path, "utf8")));
}

function isInside(folder, path) {
  const from = relative(folder, path);
  return from !== ".." && !from.startsWith(`..${sep}`) && !isAbsolute(from);
}

function* walk(folder) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!skippedFolders.has(entry.name)) yield* walk(join(folder, entry.name));
    } else if (sourceExtensions.some((extension) => entry.name.endsWith(extension))) {
      yield join(folder, entry.name);
    }
  }
}

function packageNameOf(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

function tsconfigPaths(config) {
  const options = config.compilerOptions ?? {};
  const extended = typeof config.extends === "string" ? [config.extends] : (config.extends ?? []);
  return [
    ...extended.filter((path) => path.startsWith(".")),
    ...(config.include ?? []),
    ...(config.files ?? []),
    ...(config.references ?? []).map((reference) => reference.path),
    ...(options.typeRoots ?? []),
    ...(options.rootDirs ?? []),
  ];
}

function checkTsconfig(folder, declared, label) {
  const path = join(folder, "tsconfig.json");
  if (!existsSync(path)) return [];
  const config = readJson(path);
  const violations = [];
  for (const entry of tsconfigPaths(config)) {
    const target = resolve(folder, entry.replace(/\*.*$/, ""));
    if (!isInside(folder, target)) {
      violations.push(`${label}/tsconfig.json: "${entry}" points outside the package folder`);
    }
  }
  for (const type of config.compilerOptions?.types ?? []) {
    if (type.startsWith(".")) continue;
    if (!declared.has(type) && !declared.has(`@types/${type}`)) {
      violations.push(
        `${label}/tsconfig.json: types entry "${type}" is not declared in package.json`,
      );
    }
  }
  return violations;
}

function checkManifest(manifest, label, baselineNames) {
  const violations = [];
  for (const group of ["dependencies", "devDependencies", "optionalDependencies"]) {
    for (const [name, spec] of Object.entries(manifest[group] ?? {})) {
      if (spec === "catalog:") continue;
      if (spec === "workspace:*" && baselineNames.has(name)) continue;
      violations.push(
        `${label}/package.json: ${group}.${name} is "${spec}"; use "catalog:" or "workspace:*" for a baseline package`,
      );
    }
  }
  return violations;
}

function literal(node) {
  if (node?.type === "StringLiteral") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
}

function isNodeLoader(path) {
  if (!path.isCallExpression()) return false;
  const factory = path.get("callee");
  return (
    factory.referencesImport("node:module", "createRequire") ||
    factory.referencesImport("module", "createRequire")
  );
}

function isRequire(path) {
  if (!path.isIdentifier()) return isNodeLoader(path);
  const binding = path.scope.getBinding(path.node.name);
  if (!binding) return path.node.name === "require";
  return (
    binding.constant &&
    binding.path.isVariableDeclarator() &&
    isNodeLoader(binding.path.get("init"))
  );
}

function loadsModule(callee) {
  if (isRequire(callee)) return true;
  if (!callee.isMemberExpression() && !callee.isOptionalMemberExpression()) return false;
  const { computed, property } = callee.node;
  const name = computed ? literal(property) : property.name;
  const owner = callee.get("object");
  if (name === "require")
    return owner.isIdentifier({ name: "module" }) && !owner.scope.getBinding("module");
  return (
    name === "resolve" &&
    (isRequire(owner) || (owner.isMetaProperty() && owner.node.meta.name === "import"))
  );
}

function isUrlConstructor(path) {
  return (
    (path.isIdentifier({ name: "URL" }) && !path.scope.getBinding("URL")) ||
    path.referencesImport("node:url", "URL") ||
    path.referencesImport("url", "URL")
  );
}

function parseSource(file, text) {
  const plugins = ["decoratorAutoAccessors", "deprecatedImportAssert"];
  const typed = /\.[cm]?tsx?$/.test(file);
  if (typed) plugins.push(["typescript", { dts: /\.d\.[cm]?ts$/.test(file) }]);
  if (/\.[tj]sx$/.test(file)) plugins.push("jsx");
  const options = {
    sourceType: file.endsWith(".cjs") ? "commonjs" : "unambiguous",
    createImportExpressions: true,
  };
  try {
    return parse(text, { ...options, plugins: [...plugins, "decorators"] });
  } catch (error) {
    // Parameter decorators use TypeScript's older decorator syntax.
    if (!typed || error.reasonCode !== "UnsupportedParameterDecorator") throw error;
    return parse(text, { ...options, plugins: [...plugins, "decorators-legacy"] });
  }
}

/** Check syntax and lexical bindings without running the source or loading project config. */
function visitRequests(file, text, check) {
  traverse(parseSource(file, text), {
    "ImportDeclaration|ExportNamedDeclaration|ExportAllDeclaration|ImportExpression"({ node }) {
      check(literal(node.source));
    },
    TSImportType({ node }) {
      check(literal(node.argument));
    },
    TSExternalModuleReference({ node }) {
      check(literal(node.expression));
    },
    "CallExpression|OptionalCallExpression"(path) {
      if (loadsModule(path.get("callee"))) check(literal(path.node.arguments[0]));
    },
    NewExpression(path) {
      if (!isUrlConstructor(path.get("callee"))) return;
      const specifier = literal(path.node.arguments[0]);
      if (
        specifier &&
        (/^file:/i.test(specifier) || path.get("arguments.1")?.matchesPattern("import.meta.url"))
      ) {
        check(specifier, true);
      }
    },
  });
}

function checkSource(folder, file, declared, label, ownName) {
  const violations = [];
  const text = readFileSync(file, "utf8");
  const where = `${label}/${relative(folder, file).split(sep).join("/")}`;
  function check(specifier, pathOnly = false) {
    if (!specifier) return;
    if (specifier.startsWith("/") && file.endsWith(".css")) return;
    const drive = /^[a-z]:[\\/]/i.test(specifier);
    const fileUrl = /^file:/i.test(specifier);
    if (!drive && !fileUrl && /^[a-z][a-z0-9+.-]*:/i.test(specifier)) return;
    if (pathOnly || specifier.startsWith(".") || isAbsolute(specifier) || drive || fileUrl) {
      try {
        const target = fileURLToPath(new URL(specifier, pathToFileURL(file)));
        if (isInside(folder, target)) return;
      } catch {
        // A malformed local URL cannot establish that it stays in this package.
      }
      violations.push(`${where}: "${specifier}" resolves outside the package folder`);
      return;
    }
    const name = packageNameOf(specifier);
    if (nodeBuiltins.has(name) || name === ownName || declared.has(name)) return;
    violations.push(`${where}: imports "${specifier}", which package.json does not declare`);
  }
  if (file.endsWith(".css")) {
    for (const match of text.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)) {
      check(match[1], true);
    }
  } else {
    try {
      visitRequests(file, text, check);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      return [`${where}: could not parse source (${error.message})`];
    }
  }
  return [...new Set(violations)];
}

/**
 * Returns one message per way a vendored package reaches outside its own folder.
 *
 * @param repositoryRoot - Absolute path of a repository laid out as `packages/<folder>`.
 * @param folders - The package folders to check.
 */
export function findPortabilityViolations(repositoryRoot, folders = vendoredPackageFolders) {
  const manifests = new Map(
    folders.map((name) => [name, readJson(join(repositoryRoot, "packages", name, "package.json"))]),
  );
  const baselineNames = new Set([...manifests.values()].map((manifest) => manifest.name));
  const violations = [];
  for (const [name, manifest] of manifests) {
    const folder = join(repositoryRoot, "packages", name);
    const label = `packages/${name}`;
    const declared = new Set(
      ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"].flatMap(
        (group) => Object.keys(manifest[group] ?? {}),
      ),
    );
    violations.push(...checkManifest(manifest, label, baselineNames));
    violations.push(...checkTsconfig(folder, declared, label));
    for (const file of walk(folder)) {
      violations.push(...checkSource(folder, file, declared, label, manifest.name));
    }
  }
  return violations;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const violations = findPortabilityViolations(root);
  if (violations.length > 0) {
    console.error(
      `${violations.length} portability violation(s). A vendored baseline package must type-check and test on its own:\n`,
    );
    for (const violation of violations) console.error(`  ${violation}`);
    process.exitCode = 1;
  } else {
    console.log(`Baseline packages are portable: ${vendoredPackageFolders.join(", ")}.`);
  }
}
