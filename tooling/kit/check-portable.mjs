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
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseSync } from "vite-plus";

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
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
}

function isImportMeta(node) {
  return (
    node.type === "MetaProperty" && node.meta.name === "import" && node.property.name === "meta"
  );
}

function memberName(node) {
  return node.computed ? literal(node.property) : node.property.name;
}

function isRequire(node) {
  return node.type === "Identifier" && node.name === "require";
}

function isResolver(node) {
  return (
    node.type === "MemberExpression" &&
    memberName(node) === "resolve" &&
    (isImportMeta(node.object) || isRequire(node.object))
  );
}

function isModuleUrl(node) {
  return (
    node?.type === "MemberExpression" && isImportMeta(node.object) && memberName(node) === "url"
  );
}

/** Visit only syntax, so code examples in fixtures, comments and string literals stay data. */
function visitRequests(node, check) {
  if (!node || typeof node !== "object") return;
  switch (node.type) {
    case "ImportDeclaration":
    case "ExportNamedDeclaration":
    case "ExportAllDeclaration":
    case "ImportExpression":
    case "TSImportType":
      check(literal(node.source));
      break;
    case "TSExternalModuleReference":
      check(literal(node.expression));
      break;
    case "CallExpression":
      if (isRequire(node.callee) || isResolver(node.callee)) {
        check(literal(node.arguments[0]));
      }
      break;
    case "NewExpression":
      if (
        node.callee.type === "Identifier" &&
        node.callee.name === "URL" &&
        isModuleUrl(node.arguments[1])
      ) {
        check(literal(node.arguments[0]), true);
      }
      break;
  }
  for (const child of Object.values(node)) visitRequests(child, check);
}

function checkSource(folder, file, declared, label, ownName) {
  const violations = [];
  const text = readFileSync(file, "utf8");
  const where = `${label}/${relative(folder, file).split(sep).join("/")}`;
  function check(specifier, pathOnly = false) {
    if (!specifier || specifier.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(specifier)) return;
    if (pathOnly || specifier.startsWith(".")) {
      if (!isInside(folder, resolve(dirname(file), specifier))) {
        violations.push(`${where}: "${specifier}" resolves outside the package folder`);
      }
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
    const { program, errors } = parseSync(file, text);
    if (errors.length) return [`${where}: could not parse source (${errors[0].message})`];
    visitRequests(program, check);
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
