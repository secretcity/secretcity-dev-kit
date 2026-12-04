// Keeps the generator's template (packages/create-app/template) identical to the template app.
//   vp run create-app:sync-template           copy apps/web (and the files an app needs beside it) into the template
//   vp run create-app:sync-template -- --check   fail if the template has drifted (part of `ready`)
//
// The template app (apps/web) is the one source: `vp create app` writes a copy of it, so the
// generator and the app a Copier copy starts from cannot disagree. Only the files an app in a
// monorepo needs beside `apps/web` come from the kit root (the Alchemy stack, the identity record,
// the baseline migrations and the local D1 script).
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
// Only template/app is generated; template/service is hand-written.
const templateRoot = join(root, "packages/create-app/template/app");
const skipped = new Set([
  "node_modules",
  ".cloudflare",
  ".wrangler",
  "dist",
  ".alchemy",
  ".tanstack",
]);

/** apps/web/deployment.json as a new app has it before its first deploy (BL-603 warns until then). */
export const PLACEHOLDER_DEPLOYMENT_RECORD = `${JSON.stringify(
  {
    productionDatabaseId: "00000000-0000-4000-8000-000000000001",
    previewDatabaseId: "00000000-0000-4000-8000-000000000002",
    accessAudience: "",
  },
  null,
  2,
)}\n`;

/** Every file under `directory` as a path relative to it, with forward slashes. */
function listFiles(directory) {
  const found = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (skipped.has(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(path).map((file) => `${entry.name}/${file}`));
    else if (entry.isFile()) found.push(entry.name);
  }
  return found.sort((left, right) => left.localeCompare(right));
}

/** One app file as the template carries it: deployment.json becomes the placeholder record. */
export function templateBytes(file, bytes) {
  return file === "deployment.json" ? Buffer.from(PLACEHOLDER_DEPLOYMENT_RECORD) : bytes;
}

/**
 * service.yaml with the `access` values of this app emptied (the team domain, the people, the
 * groups, the address domains and the login method), comments kept, so the template never carries one app's sign-in.
 */
export function withoutSignInSettings(source) {
  const document = parseDocument(source, { uniqueKeys: true });
  if (
    !document.hasIn(["access"]) &&
    !document.hasIn(["alchemy", "stateStore"]) &&
    !document.hasIn(["cloudflare", "domain"])
  )
    return source;
  for (const key of ["teamDomain", "loginMethod"]) {
    if (document.hasIn(["access", key])) document.setIn(["access", key], "");
  }
  for (const key of [
    "adminEmails",
    "memberEmails",
    "adminGroups",
    "memberGroups",
    "emailDomains",
  ]) {
    if (document.hasIn(["access", key])) {
      const empty = document.createNode([]);
      empty.flow = true;
      document.setIn(["access", key], empty);
    }
  }
  // So is its own hostname.
  if (document.hasIn(["cloudflare", "domain"])) document.deleteIn(["cloudflare", "domain"]);
  // The app's own state store (alchemy.stateStore) is this app's too.
  if (document.hasIn(["alchemy", "stateStore"])) {
    document.deleteIn(["alchemy", "stateStore"]);
    const rest = document.getIn(["alchemy"]);
    if (rest === null || rest === undefined || (rest.items && rest.items.length === 0)) {
      document.delete("alchemy");
    }
  }
  return document.toString({ lineWidth: 0 });
}

/**
 * The local D1 script reads the app folder from the kit's layout (`apps/web`, root migrations).
 * In a generated app it sits in the app folder beside its own `migrations`.
 */
export function adaptLocalMigrateScript(source) {
  const replacements = [
    ['new URL("../../apps/web/", import.meta.url)', 'new URL("./", import.meta.url)'],
    [
      'const MIGRATIONS_FROM_APP = "../../migrations";',
      'const MIGRATIONS_FROM_APP = "migrations";',
    ],
    ["//   vp run infra:dev:migrate", "//   vp run d1:migrate:local"],
  ];
  let adapted = source;
  for (const [from, to] of replacements) {
    if (!adapted.includes(from)) {
      throw new Error(
        `create-app sync: tooling/kit/migrate-local-d1.mjs no longer contains ${from}.`,
      );
    }
    adapted = adapted.replace(from, to);
  }
  return adapted;
}

/** The template as { relative path: bytes }, computed from the kit's sources. */
export function computeTemplate() {
  const files = new Map();
  const appFolder = join(root, "apps/web");
  for (const file of listFiles(appFolder)) {
    // The deployment record holds this app's deployed ids: the template keeps the placeholders
    // a new app starts with, which its own first deploy replaces.
    files.set(file, templateBytes(file, readFileSync(join(appFolder, file))));
  }
  files.set("alchemy.run.ts", readFileSync(join(root, "alchemy.run.ts")));
  // The identity record: the generator rewrites its identity fields and keeps `baseline.version`.
  // Stored as .tmpl: a second service.yaml in the repository would be read as a second app (BL-102).
  // This app's own sign-in settings stay out of it: a new app starts with sign-in not set up.
  files.set(
    "service.yaml.tmpl",
    Buffer.from(withoutSignInSettings(readFileSync(join(root, "service.yaml"), "utf8"))),
  );
  const migrationsFolder = join(root, "migrations");
  for (const file of listFiles(migrationsFolder)) {
    files.set(`migrations/${file}`, readFileSync(join(migrationsFolder, file)));
  }
  files.set(
    "migrate-local-d1.mjs",
    Buffer.from(
      adaptLocalMigrateScript(readFileSync(join(root, "tooling/kit/migrate-local-d1.mjs"), "utf8")),
    ),
  );
  return files;
}

function currentTemplate() {
  const files = new Map();
  if (!existsSync(templateRoot)) return files;
  for (const file of listFiles(templateRoot)) {
    files.set(file, readFileSync(join(templateRoot, file)));
  }
  return files;
}

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 12);

/** Differences between the wanted template and the one on disk, as readable lines. */
export function describeDrift(wanted, actual) {
  const lines = [];
  for (const [path, bytes] of wanted) {
    const present = actual.get(path);
    if (!present) lines.push(`missing  ${path}`);
    else if (digest(present) !== digest(bytes)) lines.push(`changed  ${path}`);
  }
  for (const path of actual.keys()) if (!wanted.has(path)) lines.push(`extra    ${path}`);
  return lines;
}

function run() {
  const wanted = computeTemplate();
  if (process.argv.includes("--check")) {
    const drift = describeDrift(wanted, currentTemplate());
    if (drift.length > 0) {
      console.error(
        `packages/create-app/template differs from apps/web:\n${drift.join("\n")}\nRun \`vp run create-app:sync-template\`.`,
      );
      process.exitCode = 1;
    }
    return;
  }
  rmSync(templateRoot, { recursive: true, force: true });
  for (const [path, bytes] of wanted) {
    const target = join(templateRoot, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
  console.log(
    `Wrote ${wanted.size} template files to ${relative(root, templateRoot).split(sep).join("/")}.`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
