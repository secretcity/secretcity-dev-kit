// Keeps the generator's template (packages/create-app/template) identical to the template app.
//   vp run create-app:sync-template           copy apps/web (and the files an app needs beside it) into the template
//   vp run create-app:sync-template -- --check   fail if the template has drifted (part of `ready`)
//
// The template app (apps/web) is the one source: `vp create app` writes a copy of it, so the
// generator and the app a Copier copy starts from cannot disagree. Only the files an app in a
// monorepo needs beside `apps/web` come from the kit root (the Alchemy stack, the identity record,
// the baseline migrations and the app-owned stack extension).
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";

const root = fileURLToPath(new URL("../../", import.meta.url));
// Only template/app is generated; template/service is hand-written.
const templateRoot = join(root, "packages/create-app/template/app");
// The shipped default of the app-owned infra/app.ts, kept identical to it in the kit. Kit tests build
// their fixtures from this copy, never from the app's own infra/app.ts, which an app edits. It is a
// .txt so no tool treats it as source.
const defaultAppRelative = "tooling/kit/fixtures/infra-app.ts.txt";
const defaultAppPath = join(root, defaultAppRelative);
// An app made from the kit has kit-app.json (written by kit:init) or, before that, the Copier answers
// file; the kit itself has only `.copier-answers.yml.jinja`.
const isApp = (folder = root) =>
  existsSync(join(folder, "kit-app.json")) || existsSync(join(folder, ".copier-answers.yml"));
const skipped = new Set(["node_modules", ".cloudflare", ".wrangler", "dist", ".alchemy"]);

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

/**
 * service.yaml with the `access` values of this app emptied (the team domain, the people, the
 * groups and the login method), comments kept, so the template never carries one app's sign-in.
 */
export function withoutSignInSettings(source) {
  const document = parseDocument(source, { uniqueKeys: true });
  if (
    !document.hasIn(["access"]) &&
    !document.hasIn(["alchemy", "stateStore"]) &&
    !document.hasIn(["alchemy", "adoptWorker"]) &&
    !document.hasIn(["cloudflare", "accountId"]) &&
    !document.hasIn(["cloudflare", "domain"])
  )
    return source;
  for (const key of ["teamDomain", "loginMethod"]) {
    if (document.hasIn(["access", key])) document.setIn(["access", key], "");
  }
  for (const key of [
    "adminEmails",
    "memberEmails",
    "emailDomains",
    "adminGroups",
    "memberGroups",
  ]) {
    if (document.hasIn(["access", key])) {
      const empty = document.createNode([]);
      empty.flow = true;
      document.setIn(["access", key], empty);
    }
  }
  // A new app chooses its own production account and hostname.
  if (document.hasIn(["cloudflare", "accountId"])) document.deleteIn(["cloudflare", "accountId"]);
  if (document.hasIn(["cloudflare", "domain"])) document.deleteIn(["cloudflare", "domain"]);
  // So is a pending Worker adoption (alchemy.adoptWorker): it names this app's own Worker.
  if (document.hasIn(["alchemy", "adoptWorker"])) document.deleteIn(["alchemy", "adoptWorker"]);
  // The app's own state store (alchemy.stateStore) is this app's too.
  if (document.hasIn(["alchemy", "stateStore"])) document.deleteIn(["alchemy", "stateStore"]);
  if (document.hasIn(["alchemy"])) {
    const rest = document.getIn(["alchemy"]);
    if (rest === null || rest === undefined || (rest.items && rest.items.length === 0)) {
      document.delete("alchemy");
    }
  }
  return document.toString({ lineWidth: 0 });
}

/** The kit's dev runner reads the app folder from the kit's layout; a generated app is its own folder. */
export function adaptDevScript(source) {
  const from = 'new URL("../../", import.meta.url)';
  if (!source.includes(from)) {
    throw new Error(`create-app sync: tooling/kit/dev.mjs no longer contains ${from}.`);
  }
  return source.replace(from, 'new URL("./", import.meta.url)');
}

/** The template as { relative path: bytes }, computed from the kit's sources. */
export function computeTemplate() {
  const files = new Map();
  const appFolder = join(root, "apps/web");
  for (const file of listFiles(appFolder)) {
    files.set(file, readFileSync(join(appFolder, file)));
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
  // Local development: the credential-free command (local-dev.mjs) and its runner, run from the
  // generated app's own folder.
  files.set("local-dev.mjs", readFileSync(join(root, "tooling/kit/local-dev.mjs")));
  files.set(
    "dev.mjs",
    Buffer.from(adaptDevScript(readFileSync(join(root, "tooling/kit/dev.mjs"), "utf8"))),
  );
  // The kit-owned contract of the extension point, and the app-owned extension point itself.
  files.set("infra/context.ts", readFileSync(join(root, "infra/context.ts")));
  // An app's own infra/app.ts is its own: the template always carries the kit's shipped default.
  files.set("infra/app.ts", readFileSync(isApp() ? defaultAppPath : join(root, "infra/app.ts")));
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

/**
 * {@link describeDrift} for the template on disk. An app made from the kit (it has kit-app.json or .copier-answers.yml)
 * owns infra/app.ts, so its edits there are not drift; every other template file must still match.
 */
export function templateDrift(wanted, actual, folder = root) {
  if (!isApp(folder)) return describeDrift(wanted, actual);
  const w = new Map(wanted);
  const a = new Map(actual);
  w.delete("infra/app.ts");
  a.delete("infra/app.ts");
  return describeDrift(w, a);
}

/** In the kit, the default-app fixture must equal infra/app.ts; an app's infra/app.ts is its own. */
export function fixtureDrift(folder = root) {
  if (isApp(folder)) return [];
  const shipped = readFileSync(join(folder, "infra/app.ts"));
  const fixture = existsSync(join(folder, defaultAppRelative))
    ? readFileSync(join(folder, defaultAppRelative))
    : undefined;
  return fixture !== undefined && digest(fixture) === digest(shipped)
    ? []
    : [`changed  ${defaultAppRelative}`];
}

function run() {
  if (!isApp()) {
    // In the kit the fixture follows infra/app.ts; check mode only reports.
    if (!process.argv.includes("--check")) {
      mkdirSync(dirname(defaultAppPath), { recursive: true });
      writeFileSync(defaultAppPath, readFileSync(join(root, "infra/app.ts")));
    }
  }
  const wanted = computeTemplate();
  if (process.argv.includes("--check")) {
    const drift = [...templateDrift(wanted, currentTemplate()), ...fixtureDrift()];
    if (drift.length > 0) {
      console.error(
        `packages/create-app/template or tooling/kit/fixtures/infra-app.ts.txt differs from what the kit produces:\n${drift.join("\n")}\nRun \`vp run create-app:sync-template\`.`,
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
