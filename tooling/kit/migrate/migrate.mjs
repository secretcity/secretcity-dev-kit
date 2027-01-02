// The migration that takes an app made from a 1.x kit to 2.0. Copier runs it from `copier.yml`
// `_migrations`, inside the app, with the new kit's clone named by `--kit`:
//
//   node <kit clone>/tooling/kit/migrate/migrate.mjs before --kit <kit clone>   (before the update)
//   node <kit clone>/tooling/kit/migrate/migrate.mjs after  --kit <kit clone>   (after the update)
//
// Before the update it (1) copies the demo files the app imports into `apps/web/src/app/demo/`, (2)
// converts the bindings the app added to `cloudflare.config.ts` into `infra/app.ts`, and (3) writes
// `kit-app.json` and `AGENTS.app.md`. It stops, changing nothing, when it meets something it cannot
// convert without guessing, and says which file, which binding and what to write. After the update it
// brings `kit-app.json` to the release the app took and lists conflict markers.
//
// It is idempotent (a second run changes nothing), deletes nothing, writes only the paths in
// `WRITABLE`, and never touches `.env*` or `.dev.vars`. Plain Node with no dependencies, because the
// kit's clone has no `node_modules`. Design: docs/migrating-to-2.md.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  realpathSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { withoutKitOnlyScriptLines, withoutKitOnlyWorkspaceLine } from "../kit-only.mjs";
import {
  blankComments,
  CONFIG_PATH,
  classifyConfig,
  findDeclarations,
  MIGRATION_MARKER,
  parseConfig,
  renderInfraApp,
  withoutDeclarations,
} from "./config-conversion.mjs";
import { DEMO_COPY_FOLDER, DEMO_FILES } from "./demo-files.mjs";
import {
  addedLines,
  changedRanges,
  convertNavigation,
  readBytes,
  renderNavigationStub,
  renderRoutesStub,
  walkOther,
} from "./helpers.mjs";

const PREFIX = "kit migration 1.x to 2.0:";
const SRC = "apps/web/src";
const NOTES_PATH = "docs/app/migration-2-0.md";
/** Where the converted infra/app.ts waits until the update has finished: Copier replaces infra/app.ts with the kit's empty one. */
export const STASH_PATH = "docs/app/migration-2-0/infra-app.ts.txt";
/** Outputs a generator writes. Put back as the release ships them before the update, they merge cleanly; the person regenerates them. */
const GENERATED_OUTPUTS = ["apps/web/src/routeTree.gen.ts", "packages/create-app/template/app/"];

/**
 * The places the migration may create or replace. Anything else is refused, `.env*` and `.dev.vars` by
 * name. `allowedWrite` also lets it rewrite the imports of an existing TypeScript file in `apps/web`.
 */
const WRITABLE = [
  `${DEMO_COPY_FOLDER}/`,
  "docs/app/migration-2-0/",
  "apps/web/src/routes/",
  "apps/web/src/app/",
  "apps/web/worker/app/",
  "infra/app.ts",
  "kit-app.json",
  "AGENTS.app.md",
  NOTES_PATH,
];

/** Where the app's own text of an edited kit file is kept (`<name>.1x.txt`), beside the stash and the one-shot marker. */
const SAVED_DIR = "docs/app/migration-2-0";
/** Written by `before`, removed by `after`: `after` does its work once per migration, never on a later update. */
export const PENDING_PATH = `${SAVED_DIR}/pending`;
const PENDING_TEXT =
  "The kit's 1.x to 2.0 migration is in progress. Its second step removes this file; delete it if it is left.\n";
export const ROUTES_STUB_PATH = "apps/web/worker/app/migrated-routes.ts";
export const NAVIGATION_STUB_PATH = "apps/web/src/app/migrated-navigation.ts";
/** Files the migration never writes or restores. */
const ENV_FILE = /(^|\/)(\.env[^/]*|\.dev\.vars[^/]*)$/;

/**
 * Kit files whose 1.x form an app may have edited, and where the same change goes in 2.0. When the
 * app's text differs from the release's, the migration keeps the app's text in `docs/app/migration-2-0/`
 * and puts the release's text back, so the update merges cleanly and nothing is lost.
 */
export const MOVED_FILES = [
  {
    path: "apps/web/worker/entry.ts",
    after:
      "Move each route into a handler listed in `appRoutes` (the stub is the worked example), then run the Worker's tests.",
  },
  {
    path: "apps/web/worker/types.ts",
    after:
      "A binding needs no declaration: 2.0 infers the Worker's `Env` from the stack. Anything else you added belongs in a file of your own.",
  },
  {
    path: "apps/web/src/lib/navigation.ts",
    after:
      "Add each entry to `appNavigation` in apps/web/src/app/navigation.ts, which the rail merges above the Administration group.",
  },
  {
    path: "apps/web/src/style.css",
    after:
      "Put your styles in a file of your own under apps/web/src/app/ and import it from apps/web/src/app/app.css, which 2.0's style.css imports last.",
  },
  {
    path: "apps/web/src/routes/index.tsx",
    after:
      "Put your page in a component under apps/web/src/app/ and import it from 2.0's starter `index` route.",
  },
  {
    path: "alchemy.run.ts",
    after:
      "Declare each remaining resource in infra/app.ts under the same stack id and return it in `env`; the kit's alchemy.run.ts is not yours to edit.",
  },
];

// ---------------------------------------------------------------------------------------------
// Small helpers

const git = (cwd, args) =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });

function readOrUndefined(path) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** `_commit` and `_src_path` from `.copier-answers.yml`, read as plain lines. */
export function readAnswers(app) {
  const text = readOrUndefined(join(app, ".copier-answers.yml")) ?? "";
  const field = (name) => {
    const match = new RegExp(`^${name}:\\s*(.+?)\\s*$`, "m").exec(text);
    return match ? match[1].replace(/^["']|["']$/g, "") : undefined;
  };
  return { commit: field("_commit"), source: field("_src_path") };
}

/** Shape of a release tag; the same test the kit applies to `_commit` in `kit-app.mjs`. */
const TAG_SHAPE = /^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
export const tagFromCommit = (commit) =>
  typeof commit === "string" && TAG_SHAPE.test(commit) ? commit : undefined;

/** The kit's address as an https Git URL, as `normaliseSource` in kit-app.mjs does; `undefined` when unsafe. */
export function normaliseSource(source) {
  if (typeof source !== "string") return undefined;
  const text = source.trim();
  let match;
  if ((match = /^gh:([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+?)(?:\.git)?$/.exec(text)))
    return `https://github.com/${match[1]}.git`;
  if ((match = /^gl:([A-Za-z0-9._/-]+?)(?:\.git)?$/.exec(text)))
    return `https://gitlab.com/${match[1]}.git`;
  if ((match = /^git@([A-Za-z0-9.-]+):([A-Za-z0-9._/-]+?)(?:\.git)?$/.exec(text)))
    return `https://${match[1]}/${match[2]}.git`;
  if ((match = /^ssh:\/\/git@([A-Za-z0-9.-]+)(?::\d+)?\/([A-Za-z0-9._/-]+?)(?:\.git)?$/.exec(text)))
    return `https://${match[1]}/${match[2]}.git`;
  if (
    (match = /^(https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?\/[A-Za-z0-9._~/-]+?)(?:\.git)?$/.exec(text))
  )
    return `${match[1]}.git`;
  return undefined;
}

/** `kit-app.json` as `kitAppText` in kit-app.mjs lays it out. */
export function kitAppText(app) {
  const lay = (value, indent, prefixLength) => {
    if (Array.isArray(value)) {
      const inline = `[${value.map((item) => JSON.stringify(item)).join(", ")}]`;
      if (indent.length + prefixLength + inline.length + 1 <= 100) return inline;
      const inner = `${indent}  `;
      return `[\n${value.map((item) => `${inner}${JSON.stringify(item)}`).join(",\n")}\n${indent}]`;
    }
    if (value !== null && typeof value === "object") {
      const entries = Object.entries(value);
      if (entries.length === 0) return "{}";
      const inner = `${indent}  `;
      const lines = entries.map(([key, item]) => {
        const head = `${JSON.stringify(key)}: `;
        return `${inner}${head}${lay(item, inner, head.length)}`;
      });
      return `{\n${lines.join(",\n")}\n${indent}}`;
    }
    return JSON.stringify(value);
  };
  return `${lay(app, "", 0)}\n`;
}

/** `DEFAULT_PATHS` and `DEFAULT_VALUES` read from the kit's own `upgradability.ts`, so they are never copied here. */
export function readDefaults(kit) {
  const text = readOrUndefined(join(kit, "packages/baseline-check/src/upgradability.ts"));
  if (text === undefined)
    throw new Error("the kit's packages/baseline-check/src/upgradability.ts is missing");
  const literal = (name, open, close) => {
    const start = text.indexOf(`export const ${name}`);
    const from = text.indexOf(open, text.indexOf("=", start));
    const to = text.indexOf(`${close};`, from);
    if (start === -1 || from === -1 || to === -1)
      throw new Error(`${name} is not where the migration expects it in upgradability.ts`);
    return JSON.parse(
      text
        .slice(from, to + 1)
        .replace(/\/\/[^\n]*/g, "")
        .replace(/,(\s*[}\]])/g, "$1"),
    );
  };
  return { paths: literal("DEFAULT_PATHS", "[", "]"), values: literal("DEFAULT_VALUES", "{", "}") };
}

function readSnapshot(root) {
  try {
    return JSON.parse(readFileSync(join(root, "tooling/kit/kit-files.json"), "utf8"));
  } catch {
    return undefined;
  }
}

function allowedWrite(app, relative) {
  const normal = posix.normalize(relative.split("\\").join("/"));
  if (normal.startsWith("..") || normal.startsWith("/")) return false;
  if (/(^|\/)(\.env[^/]*|\.dev\.vars[^/]*)$/.test(normal)) return false;
  if (
    WRITABLE.some((entry) => (entry.endsWith("/") ? normal.startsWith(entry) : normal === entry))
  ) {
    return true;
  }
  // The app's own source files may have their imports rewritten, but only files that already exist.
  return (
    /^apps\/web\/(src|worker)\/.+\.(ts|tsx|mts)$/.test(normal) && existsSync(join(app, normal))
  );
}

function walk(app, folder) {
  const found = [];
  const start = join(app, folder);
  if (!existsSync(start)) return found;
  for (const entry of readdirSync(start, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git" || entry.isSymbolicLink()) continue;
    const relative = posix.join(folder, entry.name);
    if (entry.isDirectory()) found.push(...walk(app, relative));
    else if (/\.(ts|tsx|mts)$/.test(entry.name)) found.push(relative);
  }
  return found;
}

// ---------------------------------------------------------------------------------------------
// Imports

const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\2/g;

/** The relative specifiers of a source file (`./x.ts`, `../y.tsx`). */
export function relativeSpecifiers(text) {
  return [...text.matchAll(SPECIFIER)]
    .map((match) => match[3])
    .filter((spec) => spec.startsWith("."));
}

/** The bare package names a source file imports (`react`, `@scope/pkg`). */
export function packageSpecifiers(text) {
  const names = new Set();
  for (const match of text.matchAll(SPECIFIER)) {
    const spec = match[3];
    if (spec.startsWith(".") || spec.startsWith("node:") || spec.startsWith("/")) continue;
    names.add(spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0]);
  }
  return names;
}

const EXTENSIONS = ["", ".ts", ".tsx", ".mts", "/index.ts", "/index.tsx"];

/** A specifier without its `?raw`-style query. */
export const stripQuery = (spec) => spec.split("?")[0];

/** Rewrites each relative specifier of `text`, a file now at `newFile`, through `target(oldPath) => newPath`. */
export function rewriteSpecifiers({ text, oldFile, newFile, target }) {
  return text.replace(SPECIFIER, (whole, lead, quote, spec) => {
    if (!spec.startsWith(".")) return whole;
    const query = spec.includes("?") ? spec.slice(spec.indexOf("?")) : "";
    const resolved = posix.normalize(posix.join(posix.dirname(oldFile), stripQuery(spec)));
    const moved = target(resolved);
    const newTarget = moved ?? resolved;
    if (moved === undefined && oldFile === newFile) return whole;
    let relative = posix.relative(posix.dirname(newFile), newTarget);
    if (!relative.startsWith(".")) relative = `./${relative}`;
    return `${lead}${quote}${relative}${query}${quote}`;
  });
}

/**
 * Imports of a demo file that a rewrite cannot follow: a `?raw`-style query, or a root-absolute path
 * (`/src/pages/x.tsx`). They would break at the update, so the person fixes them first.
 */
function specifierProblems(file, text, appDemo) {
  const found = [];
  const lines = text.split("\n");
  lines.forEach((line, index) => {
    for (const match of line.matchAll(new RegExp(SPECIFIER.source, "g"))) {
      const spec = match[3];
      const bare = stripQuery(spec);
      if (spec.startsWith(".") && spec.includes("?")) {
        const resolved = posix.normalize(posix.join(posix.dirname(file), bare));
        if (appDemo(resolved)) {
          found.push(
            `${file}:${index + 1}: it imports a demo file with a query (\`${spec.slice(spec.indexOf("?"))}\`), which the migration does not follow. Copy ${appDemo(resolved)} to a file of your own under apps/web/src/app/, import that, commit, and run the update again.`,
          );
        }
      } else if (spec.startsWith("/")) {
        const demo = [bare, `apps/web${bare}`, bare.slice(1)]
          .map((candidate) => appDemo(posix.normalize(candidate.replace(/^\//, ""))))
          .find(Boolean);
        if (demo) {
          found.push(
            `${file}:${index + 1}: it imports a demo file by a root-absolute path (${bare}), which the migration does not follow. Import a copy of ${demo} from apps/web/src/app/ by a relative path, commit, and run the update again.`,
          );
        }
      }
    }
  });
  return found;
}

/** A path as fish reads it inside single quotes: `\\` and `'` are escaped. */
export const fishQuote = (path) => `'${path.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;

// ---------------------------------------------------------------------------------------------
// The plan

/**
 * Works out what the migration would do, without writing. `release` reads a file of the release the
 * app was made from (`undefined` when it has none); `releaseFiles` lists that release.
 * Returns `{ problems, writes, notes }`; a non-empty `problems` means nothing may be written.
 */
export function plan({ app, kit, release, releaseFiles, answers }) {
  const problems = [];
  const writes = new Map();
  const notes = [];
  const readApp = (path) => readOrUndefined(join(app, path));

  const serviceId = (text) => /^id:\s*(.+?)\s*$/m.exec(text ?? "")?.[1];
  const appId = serviceId(readApp("service.yaml"));
  const kitId = serviceId(release("service.yaml"));
  const identity = (text) =>
    kitId && appId && kitId !== appId ? text.replaceAll(kitId, appId) : text;
  const sameAsRelease = (path) => {
    const current = readApp(path);
    const kitText = release(path);
    return (
      current !== undefined &&
      kitText !== undefined &&
      // The app's id in place of the kit's, or the release's own text (put back by an earlier run).
      [identity(kitText), kitText].some(
        (text) => current.replace(/\r\n/g, "\n") === text.replace(/\r\n/g, "\n"),
      )
    );
  };

  const kitFiles = new Set(
    (() => {
      try {
        return git(kit, ["ls-files"]).split("\n").filter(Boolean);
      } catch {
        return [];
      }
    })(),
  );
  const restores = new Set();
  const idRestores = [];
  const removals = [];
  // The formatter re-wraps a line once the app's id is shorter than the kit's, so layout and trailing commas are not compared.
  const layoutless = (text) => text.replace(/\s+/g, "").replace(/,(?=[)\]}])/g, "");
  const sameButForId = (a, b) => layoutless(a) === layoutless(b);
  const stage = (path, text) => {
    if (readApp(path) === text) return;
    writes.set(path, text);
  };
  const savedBy = new Map();
  /** The saved copy's name; two paths that map to one name are refused, here and against what is on disk. */
  const savedName = (path) => {
    const name = `${SAVED_DIR}/${path.replace(/^apps\/web\//, "").replaceAll("/", "-")}.1x.txt`;
    const other = savedBy.get(name);
    if (other !== undefined && other !== path) {
      problems.push(
        `${name}: both ${other} and ${path} would be kept there. Rename one of them (or move one into a folder of your own) and run the update again. Nothing was changed.`,
      );
      return undefined;
    }
    savedBy.set(name, path);
    return name;
  };
  /** Keeps the app's text of a kit file in a file of its own, and puts the release's text back so the update merges. */
  const saveAndRestore = (path, kitText, current) => {
    const saveAs = savedName(path);
    if (saveAs === undefined) return undefined;
    const existing = readApp(saveAs);
    if (existing !== undefined && existing !== current) {
      problems.push(
        `${saveAs}: it exists and is not your current ${path}. Move it aside and run the update again. Nothing was changed.`,
      );
      return undefined;
    }
    stage(saveAs, current);
    writes.set(path, kitText);
    restores.add(path);
    return saveAs;
  };

  // 1. The bindings the app added to cloudflare.config.ts, and their 1.x declarations in alchemy.run.ts.
  const currentConfig = readApp(CONFIG_PATH);
  const releaseConfig = release(CONFIG_PATH);
  let converted = [];
  const declarations = [];
  if (currentConfig !== undefined && releaseConfig !== undefined) {
    // The release's config with the app's id, or as shipped (an earlier run puts an untouched one back).
    const attempts = [identity(releaseConfig), releaseConfig].map((text) =>
      classifyConfig({ current: parseConfig(currentConfig), release: parseConfig(text) }),
    );
    const result = attempts.find((attempt) => attempt.problems.length === 0) ?? attempts[0];
    problems.push(...result.problems);
    if (result.problems.length === 0) converted = result.converted;
  }
  const alchemyText = readApp("alchemy.run.ts");
  const resources = converted.filter((item) => item.kind === "r2" || item.kind === "queue");
  const resourceProblems = [];
  const resourceNotes = [];
  if (resources.length > 0) {
    const found = alchemyText === undefined ? [] : findDeclarations(alchemyText, appId);
    const unreadable = found.filter((declaration) => declaration.name === undefined);
    const matching = (item, name) => found.filter((d) => d.kind === item.kind && d.name === name);
    const word = (item) => (item.kind === "r2" ? "bucket" : "queue");
    const noDeclaration = (item, name, hits) =>
      `${item.name} (${word(item)} ${name}): alchemy.run.ts ${hits.length > 1 ? "declares it more than once" : "has no declaration of it that the migration can read"}. It reads a declaration whose \`name\` is a plain string, or a template made only of \${stackName} and text (${appId ?? "your service id"} is put in for stackName), and it never guesses a stack id: a new id for the name of an existing resource adopts the resource, and the old id is then deleted with it.${unreadable.length > 0 ? ` Declarations it could not read: ${unreadable.map((d) => d.id).join(", ")}.` : ""} It needs the form \`${item.kind === "r2" ? "Cloudflare.R2.Bucket" : "Cloudflare.Queues.Queue"}("Id", { name: ... })\`, with nothing chained after it. To go on, write the \`name\` of the declaration as the plain string "${name}" (the name it has now) and run the update again.`;
    const extraOptions = (item, hit, role, twin) => {
      const keys = hit.keys
        .filter((key) => key !== "name")
        .map((key) => `\`${key}\``)
        .join(", ");
      const head = `${item.name}: its declaration ${hit.id} in alchemy.run.ts sets ${keys} besides \`name\`, and the migration does not copy options (Alchemy replaces a ${word(item)} when some of them change). To carry it over by hand, keeping the stack id ${hit.id}: copy the declaration down; delete the ${item.name} binding from ${CONFIG_PATH}, and the declaration with the lines that name it from alchemy.run.ts; commit; run the update; then, before anyone plans, `;
      if (role === "preview")
        return `${head}declare it in infra/app.ts with the same id, name and options, only under \`if (context.isProduction) { ... }\`, with \`.pipe(Alchemy.RemovalPolicy.retain())\`, bound to nothing: it is the 1.x Preview ${word(item)}, nothing binds it any more, and it must never be returned in \`env\`. \`vp run infra:plan\` must then show it unchanged.`;
      return `${head}declare it in infra/app.ts with the same id, name and options and \`.pipe(Alchemy.RemovalPolicy.retain(context.isProduction))\`, and return it in \`env\` as ${item.name}.${twin === undefined ? "" : ` Its 1.x Preview twin ${twin.id} is declared too: carry that over the same way, but only under \`if (context.isProduction) { ... }\` with \`.pipe(Alchemy.RemovalPolicy.retain())\`, bound to nothing, never in \`env\`.`} \`vp run infra:plan\` must then show it unchanged.`;
    };
    for (const item of resources) {
      const hits = matching(item, item.resourceName);
      const twin = item.previewName ? matching(item, item.previewName)[0] : undefined;
      if (hits.length !== 1) resourceProblems.push(noDeclaration(item, item.resourceName, hits));
      else if (hits[0].keys.some((key) => key !== "name"))
        resourceProblems.push(extraOptions(item, hits[0], "production", twin));
      else {
        item.logicalId = hits[0].id;
        declarations.push(hits[0]);
      }
      if (!item.previewName) continue;
      const previews = matching(item, item.previewName);
      if (previews.length === 1 && previews[0].keys.some((key) => key !== "name")) {
        resourceProblems.push(extraOptions(item, previews[0], "preview"));
      } else if (previews.length === 1) {
        item.previewLogicalId = previews[0].id;
        declarations.push(previews[0]);
        resourceNotes.push(
          `${item.name}: the 1.x Preview ${word(item)} ${item.previewName} (stack id ${previews[0].id}) is in your production state. Nothing binds it any more, but infra/app.ts declares it again in production with \`Alchemy.RemovalPolicy.retain()\`, so no plan deletes it. It stays until you remove it on purpose: delete that \`if (context.isProduction)\` block from infra/app.ts, run \`vp run infra:plan\` (it must show the stack forgetting ${previews[0].id} and deleting nothing), and have a person empty and delete ${item.previewName} in the Cloudflare dashboard if it should go.`,
        );
      } else if (previews.length > 1 || unreadable.length > 0) {
        resourceProblems.push(noDeclaration(item, item.previewName, previews));
      } else if (
        alchemyText !== undefined &&
        blankComments(alchemyText).includes(item.previewName)
      ) {
        resourceProblems.push(noDeclaration(item, item.previewName, previews));
      } else {
        resourceNotes.push(
          `${item.name}: alchemy.run.ts has no declaration of the Preview ${word(item)} ${item.previewName}, so the stack holds no row for it and a plan does not touch it. If it exists in the account it stays there, outside the stack.`,
        );
      }
    }
  }
  // An update that stopped part way (Copier asked a question, the person committed, and ran it again) leaves the
  // stash and `alchemy.run.ts` already put back: the stack ids are then in the stash, so it is reused, never rewritten.
  const stashText = readApp(STASH_PATH);
  const reusingStash = stashText !== undefined && stashText.includes(MIGRATION_MARKER);
  let text = converted.length > 0 ? renderInfraApp(converted) : undefined;
  if (reusingStash && converted.length > 0) {
    if (resourceProblems.length === 0 && resources.every((item) => item.logicalId !== undefined)) {
      if (text !== stashText) {
        problems.push(
          `${STASH_PATH}: an earlier run kept the converted infra/app.ts here, and what the migration reads now gives a different one. It does not overwrite a stash with other stack ids. Compare them; if the stash is right, restore alchemy.run.ts and ${CONFIG_PATH} from the release and run the update again; if your files are right, delete the folder docs/app/migration-2-0/ and run it again.`,
        );
      }
    } else {
      const missing = converted.filter((item) => !new RegExp(`\\b${item.name}:`).test(stashText));
      if (missing.length > 0) {
        problems.push(
          `${STASH_PATH}: an earlier run kept the converted infra/app.ts here, but it does not hold ${missing.map((m) => m.name).join(", ")}, and alchemy.run.ts has been put back, so the stack ids cannot be read again. Restore alchemy.run.ts from docs/app/migration-2-0/alchemy.run.ts.1x.txt, delete the folder docs/app/migration-2-0/, and run the update again.`,
        );
      } else {
        text = stashText;
        resourceNotes.length = 0;
        resourceNotes.push(
          `An earlier run of the migration stopped part way. Its converted infra/app.ts (${STASH_PATH}) was reused, with the stack ids it read from alchemy.run.ts then (alchemy.run.ts has been put back since). Its notes about each Preview resource are in the guide, docs/migrating-to-2.md.`,
        );
        resourceProblems.length = 0;
      }
    }
  }
  problems.push(...resourceProblems);
  notes.push(...resourceNotes);
  if (converted.length > 0 && text !== undefined) {
    const existing = readApp("infra/app.ts");
    if (existing !== undefined && existing !== text && !existing.includes(MIGRATION_MARKER)) {
      problems.push(
        `infra/app.ts: it exists and the migration did not write it, so it cannot add ${converted.map((c) => c.name).join(", ")} to it. Add each binding from ${CONFIG_PATH} to it by hand (context.secret("NAME") for a secret, a Cloudflare resource, or a plain string, returned in \`env\`), delete those entries from ${CONFIG_PATH}, and run the update again.`,
      );
    } else {
      stage(STASH_PATH, text);
      notes.push(
        `Converted ${converted.length} binding(s) from ${CONFIG_PATH}; the update then writes them to infra/app.ts (the converted file is also kept at ${STASH_PATH}): ${converted.map((c) => `${c.name} (${c.kind})`).join(", ")}. ${converted.some((c) => c.kind === "secret") ? "A secret is read from the environment of the person who runs the plan or deploy (export it under the same name; a value set with `cf workers secrets bulk` is not carried over, because Alchemy uploads the Worker with only the bindings the stack declares: docs/migrating-to-2.md, step 3). " : ""}Run \`vp run infra:plan\` before anyone applies, and check that every resource that already exists is adopted and none is created a second time or destroyed.`,
      );
    }
  }

  // 2. Kit files the app edited that 2.0 keeps in a different place: the app's text is kept in a file of its
  // own and the release's text put back, so the update merges cleanly and nothing the app wrote is lost.
  for (const moved of MOVED_FILES) {
    const current = readApp(moved.path);
    const kitText = release(moved.path);
    if (current === undefined || kitText === undefined || sameAsRelease(moved.path)) continue;
    const lines = changedRanges(identity(kitText), current);
    if (moved.path === "apps/web/worker/types.ts") {
      const names = new Set(converted.map((item) => item.name));
      const stripped = current.replace(
        /^[ \t]*readonly\s+(\w+)\?:\s*Env\["\1"\];[ \t]*\n/gm,
        (whole, name) => (names.has(name) ? "" : whole),
      );
      if (stripped !== current && sameButForId(identity(kitText), stripped)) {
        writes.set(moved.path, kitText);
        restores.add(moved.path);
        notes.push(
          `Put apps/web/worker/types.ts back as the release ships it: the only changes were lines for ${[...names].filter((name) => current.includes(`readonly ${name}?`)).join(", ")}, and 2.0 types a binding from infra/app.ts.`,
        );
        continue;
      }
    }
    if (moved.path === "alchemy.run.ts" && declarations.length > 0) {
      const stripped = withoutDeclarations(current, declarations);
      if (sameButForId(identity(kitText), stripped)) {
        const saveAs = saveAndRestore(moved.path, kitText, current);
        if (saveAs === undefined) continue;
        notes.push(
          `Put alchemy.run.ts back as the release ships it: apart from the declarations of ${declarations.map((d) => d.id).join(", ")} and the lines that name them, it had no change, and those declarations now stand in infra/app.ts under the same stack ids. Your whole file is kept at ${saveAs}.`,
        );
        continue;
      }
    }
    if (moved.path === "apps/web/src/lib/navigation.ts") {
      const result = convertNavigation(current, identity(kitText));
      if (result) {
        const stubPath = "apps/web/src/app/migrated-navigation.ts";
        stage(stubPath, result.stub);
        writes.set(moved.path, kitText);
        restores.add(moved.path);
        notes.push(
          `Moved your ${result.count} navigation group(s) from apps/web/src/lib/navigation.ts into ${stubPath}, and put the release's navigation.ts back. The update then adds them to \`appNavigation\`, so the rail shows them above Administration.`,
        );
        continue;
      }
    }
    const saveAs = saveAndRestore(moved.path, kitText, current);
    if (saveAs === undefined) continue;
    let extra = "";
    if (moved.path === "apps/web/worker/entry.ts") {
      const stubPath = ROUTES_STUB_PATH;
      stage(stubPath, renderRoutesStub(addedLines(identity(kitText), current)));
      extra = ` A stub with a worked example is at ${stubPath}; the update lists it in \`appRoutes\`.`;
    }
    if (moved.path === "apps/web/src/lib/navigation.ts") {
      stage(NAVIGATION_STUB_PATH, renderNavigationStub(addedLines(identity(kitText), current)));
      extra = ` Your added lines are in a comment in ${NAVIGATION_STUB_PATH}, which the update adds to \`appNavigation\` (empty until you move them).`;
    }
    notes.push(
      `${moved.path}: you changed it (${lines}). Your version is kept at ${saveAs} and the release's put back. ${moved.after}${extra}`,
    );
  }

  // 3. The demo files the app imports, the app's own files in folders 2.0 gives to the kit, and the edited
  // demo files the update would otherwise delete.
  const demoSet = new Set(DEMO_FILES.map((file) => `${SRC}/${file}`));
  const appDemo = (path) =>
    EXTENSIONS.map((ext) => `${path}${ext}`).find((candidate) => demoSet.has(candidate));
  const isGenerated = (file) =>
    GENERATED_OUTPUTS.some((entry) => file === entry || file.startsWith(entry));
  const sourceFiles = [...walk(app, SRC), ...walk(app, "apps/web/worker")];
  const candidates = sourceFiles.filter(
    (file) =>
      !demoSet.has(file) &&
      !file.startsWith(`${DEMO_COPY_FOLDER}/`) &&
      !isGenerated(file) &&
      !(releaseFiles.has(file) && sameAsRelease(file)) &&
      !writes.has(file),
  );
  for (const file of [...candidates, ...sourceFiles.filter((f) => demoSet.has(f))]) {
    problems.push(...specifierProblems(file, readApp(file), appDemo));
  }
  const imported = (file) =>
    relativeSpecifiers(readApp(file))
      .map((spec) => appDemo(posix.normalize(posix.join(posix.dirname(file), stripQuery(spec)))))
      .filter((demo) => demo !== undefined && existsSync(join(app, demo)));
  const toCopy = new Set();
  const queue = candidates.flatMap(imported);
  // An edited demo file (not a route) is kept even if nothing imports it.
  const editedDemo = [...demoSet].filter(
    (file) =>
      existsSync(join(app, file)) &&
      !file.startsWith(`${SRC}/routes/`) &&
      releaseFiles.has(file) &&
      !sameAsRelease(file),
  );
  queue.push(...editedDemo);
  while (queue.length > 0) {
    const file = queue.pop();
    if (toCopy.has(file)) continue;
    toCopy.add(file);
    queue.push(...imported(file));
  }
  const demoPath = (file) => `${DEMO_COPY_FOLDER}/${file.slice(SRC.length + 1)}`;
  const outside = candidates
    .filter(
      (file) =>
        !releaseFiles.has(file) &&
        !file.startsWith(`${SRC}/routes/`) &&
        !file.startsWith(`${SRC}/app/`) &&
        !file.startsWith("apps/web/worker/app/"),
    )
    .sort((a, b) => a.localeCompare(b));
  const ownPath = (file) =>
    file.startsWith(`${SRC}/`)
      ? `${SRC}/app/${file.slice(SRC.length + 1)}`
      : `apps/web/worker/app/${file.slice("apps/web/worker/".length)}`;
  const moves = new Map([...toCopy].map((file) => [file, demoPath(file)]));
  for (const file of outside) moves.set(file, ownPath(file));
  const target = (oldPath) => {
    for (const ext of EXTENSIONS) {
      const copy = moves.get(`${oldPath}${ext}`);
      if (copy !== undefined) return ext === "" ? copy : copy.slice(0, -ext.length);
    }
    return undefined;
  };
  for (const [file, copy] of [...moves].sort()) {
    const text = rewriteSpecifiers({ text: readApp(file), oldFile: file, newFile: copy, target });
    const existing = readApp(copy);
    if (existing !== undefined && existing !== text) {
      problems.push(
        `${copy}: it exists and is not the copy of ${file} the migration would write. Move it aside and run the update again. Nothing was changed.`,
      );
      continue;
    }
    stage(copy, text);
  }
  const rewritten = [];
  for (const file of candidates) {
    const text = rewriteSpecifiers({ text: readApp(file), oldFile: file, newFile: file, target });
    if (text !== readApp(file)) {
      stage(file, text);
      rewritten.push(file);
    }
  }
  if (toCopy.size > 0) {
    notes.push(
      `Copied ${toCopy.size} demo file(s) into ${DEMO_COPY_FOLDER}/ (${[...toCopy]
        .sort()
        .map((f) => f.slice(SRC.length + 1))
        .join(
          ", ",
        )}): the files your app imports, and any demo file you edited, which the 2.0 kit no longer ships and the update would delete. ${rewritten.length} of your file(s) now import the copies. The originals are not deleted here: the update removes the ones the 2.0 kit no longer ships.${editedDemo.length > 0 ? ` You edited ${editedDemo.map((f) => f.slice(SRC.length + 1)).join(", ")}: the copy is your edited version, and nothing imports it until you do.` : ""}`,
    );
    const releasePackage = release("apps/web/package.json");
    const kitPackage = readOrUndefined(join(kit, "apps/web/package.json"));
    if (releasePackage && kitPackage) {
      const dependencies = (text) => Object.keys({ ...JSON.parse(text).dependencies });
      const before = new Set(dependencies(releasePackage));
      const after = new Set(dependencies(kitPackage));
      const missing = [
        ...new Set([...toCopy].flatMap((file) => [...packageSpecifiers(readApp(file))])),
      ]
        .filter((name) => before.has(name) && !after.has(name))
        .sort();
      if (missing.length > 0) {
        notes.push(
          `The copied files import ${missing.join(", ")}, which 2.0 no longer ships in apps/web. After the update, add ${missing.length === 1 ? "it" : "each"} to apps/web/package.json \`dependencies\` (an app may add entries there) and run \`vp install\`.`,
        );
      }
    }
  }
  if (outside.length > 0) {
    notes.push(
      `Copied ${outside.length} of your own file(s) from folders 2.0 gives to the kit to folders your app owns, and pointed your imports at the copies: ${outside
        .map((file) => `${file} to ${ownPath(file)}`)
        .join(
          ", ",
        )}. The originals stay (the migration never deletes your files). \`vp run kit:upstream-check\` fails on them until you remove them, after the update: \`git rm -f ${outside.map(fishQuote).join(" ")}\`.`,
    );
    removals.push(...outside);
  }
  const others = [...walkOther(app, SRC), ...walkOther(app, "apps/web/worker")].filter(
    (file) =>
      !releaseFiles.has(file) &&
      !file.startsWith(`${SRC}/app/`) &&
      !file.startsWith("apps/web/worker/app/") &&
      !file.startsWith(`${SRC}/routes/`),
  );
  if (others.length > 0) {
    notes.push(
      `These files of yours are not TypeScript, so they were not copied: ${others.join(", ")}. Move each to \`apps/web/src/app/\` by hand and fix whatever imports it.`,
    );
  }

  // Release files that 2.0 deletes and the app edited (the demo files above aside): kept, not lost.
  if (kitFiles.size > 0) {
    for (const path of [...releaseFiles].sort()) {
      if (
        kitFiles.has(path) ||
        isGenerated(path) ||
        path === CONFIG_PATH ||
        path === "apps/web/deployment.json" ||
        moves.has(path)
      )
        continue;
      if (sameAsRelease(path)) continue;
      const bytes = readBytes(join(app, path));
      if (bytes === undefined) continue;
      if (bytes.includes(0)) {
        problems.push(
          `${path}: you changed it, 2.0 deletes it, and it is not text, so it cannot be kept for you. Copy it somewhere outside the kit's folders, commit, and run the update again. Nothing was changed.`,
        );
        continue;
      }
      const saveAs = savedName(path);
      if (saveAs === undefined) continue;
      const existing = readApp(saveAs);
      if (existing !== undefined && existing !== bytes.toString("utf8")) {
        problems.push(
          `${saveAs}: it exists and is not your current ${path}. Move it aside and run the update again.`,
        );
        continue;
      }
      stage(saveAs, bytes.toString("utf8"));
      notes.push(
        `${path}: you changed it and 2.0 deletes it, so your version is kept at ${saveAs}. To put it back after the update: \`git mv ${saveAs} ${path}\`.`,
      );
    }
  }

  // 4. kit-app.json and AGENTS.app.md.
  if (readApp("kit-app.json") === undefined) {
    let defaults;
    try {
      defaults = readDefaults(kit);
    } catch (error) {
      problems.push(`kit-app.json: ${error.message}. Nothing was changed.`);
    }
    if (defaults) {
      const snapshot = readSnapshot(kit);
      const repository = normaliseSource(answers.source) ?? snapshot?.kit?.repository;
      const tag = tagFor({ answers, kit }).value;
      if (!repository || !tag) {
        problems.push(
          "kit-app.json: the kit's address or release could not be read from .copier-answers.yml or the kit's snapshot. Nothing was changed.",
        );
      } else {
        stage(
          "kit-app.json",
          kitAppText({
            schemaVersion: 1,
            upstream: "tracked",
            kit: { repository, tag },
            paths: defaults.paths,
            values: defaults.values,
          }),
        );
        notes.push(
          "Wrote kit-app.json with `upstream: tracked`: the app keeps taking kit releases. Only the person can approve detaching (docs/upgrades.md).",
        );
      }
    }
  }
  if (appId) {
    notes.push(
      `service.yaml: a Worker that \`cf deploy\` uploaded under 1.x is not Alchemy's, so the first 2.0 plan stops unless service.yaml says to adopt it. When the kit release that checks this field is in your tree, add \`alchemy:\` with \`adoptWorker: ${appId}\` under it (exactly your service id) before the first plan, and remove it by pull request after the first apply. The migration does not write it: this kit's catalog validator does not know the field yet and would refuse it.`,
    );
  }
  if (readApp("AGENTS.app.md") === undefined) {
    const name =
      /^ {2}name:\s*"?(.+?)"?\s*$/m.exec(readApp("service.yaml") ?? "")?.[1] ?? appId ?? "This app";
    stage(
      "AGENTS.app.md",
      `# ${name}: rules for agents\n\nThis app's own rules for agents. They add to AGENTS.md and never weaken it.\n`,
    );
  }

  // 5. Kit files that differ from the release only by the app's id (`kit:init` wrote it), and generated
  // outputs: put back as the release ships them, so the update merges them cleanly. Nothing of the app's own is lost.
  for (const path of [...releaseFiles].sort()) {
    const current = readApp(path);
    const kitText = release(path);
    if (current === undefined || kitText === undefined || current === kitText) continue;
    if (writes.has(path) || ENV_FILE.test(path)) continue;
    const generated = GENERATED_OUTPUTS.some((entry) => path === entry || path.startsWith(entry));
    if (generated || (sameButForId(identity(kitText), current) && path !== "service.yaml")) {
      restores.add(path);
      idRestores.push(path);
      writes.set(path, kitText);
    }
  }
  if (idRestores.length > 0) {
    notes.push(
      `Put ${idRestores.length} file(s) back as the release ships them so the update merges them without conflict: ${idRestores.join(", ")}. They are the kit's generated outputs or carried only the app's id. After the update, run \`vp run build\` (it regenerates the route tree) and \`vp run create-app:sync-template\`.`,
    );
  }

  // The one-shot marker: `after` does its work only when this is here, and removes it.
  stage(PENDING_PATH, PENDING_TEXT);
  // The record is rewritten whenever this run changes anything else. A run that stopped part way and is run again
  // keeps what the earlier run said, so the record never loses a step.
  if (problems.length === 0) {
    const others = [...writes.keys()].filter(
      (path) => path !== PENDING_PATH && path !== NOTES_PATH,
    );
    const earlier = (readApp(NOTES_PATH) ?? "")
      .split("\n")
      .filter((line) => line.startsWith("- "))
      .map((line) => line.slice(2));
    if (others.length > 0 || readApp(NOTES_PATH) === undefined) {
      const kept = reusingStash ? earlier : [];
      stage(
        NOTES_PATH,
        renderNotes([...kept, ...notes.filter((note) => !kept.includes(note))], removals),
      );
    }
  }
  return { problems, writes, notes, restores };
}

function renderNotes(notes, removals = []) {
  return [
    "# Migrating this app from kit 1.x to 2.0",
    "",
    "The kit's migration wrote this when you ran `copier update`. It lists what it changed, so you can check it.",
    "",
    ...notes.map((note) => `- ${note}`),
    "",
    removals.length > 0
      ? `Remove the originals of the files copied above: \`git rm -f ${removals.map(fishQuote).join(" ")}\`.`
      : undefined,
    removals.length > 0 ? "" : undefined,
    "Next: run `vp install`, `vp run build`, `vp run create-app:sync-template` and `vp run ready`. If the update left conflict markers, `ready` fails until they are resolved.",
    "",
  ]
    .filter((line) => line !== undefined)
    .join("\n");
}

// ---------------------------------------------------------------------------------------------
// Running

function applyWrites(app, writes, restores = new Set()) {
  for (const [path] of writes) {
    if (ENV_FILE.test(path) || (!restores.has(path) && !allowedWrite(app, path)))
      throw new Error(
        `refusing to write ${path}: it is outside the places the migration may write`,
      );
    // A folder on the way that is a symbolic link could send the write outside the app.
    let folder = app;
    for (const part of posix
      .dirname(path)
      .split("/")
      .filter((p) => p !== ".")) {
      folder = join(folder, part);
      if (lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink())
        throw new Error(
          `refusing to write ${path}: ${posix.relative(app, folder) || part} is a symbolic link`,
        );
    }
    if (lstatSync(join(app, path), { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error(`refusing to write ${path}: it is a symbolic link`);
  }
  for (const [path, text] of writes) {
    mkdirSync(dirname(join(app, path)), { recursive: true });
    writeFileSync(join(app, path), text);
  }
}

/** The release the app was made from, read from the kit's clone with Git. */
function releaseReader(kit, commit) {
  try {
    git(kit, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]);
  } catch {
    return undefined;
  }
  const files = new Set(
    git(kit, ["ls-tree", "-r", "--name-only", `${commit}^{commit}`])
      .split("\n")
      .filter(Boolean),
  );
  const read = (path) => {
    if (!files.has(path)) return undefined;
    try {
      return git(kit, ["show", `${commit}:${path}`]);
    } catch {
      return undefined;
    }
  };
  return { read, files };
}

/** Is this the 1.x layout? The 1.x kit kept the Worker's bindings in `apps/web/cloudflare.config.ts`. */
export const isOneX = (app) =>
  existsSync(join(app, CONFIG_PATH)) && !existsSync(join(app, "infra/context.ts"));

export function before({ app, kit, log = console.log, error = console.error }) {
  if (!isOneX(app)) {
    log(
      `${PREFIX} this app is not a 1.x copy (no ${CONFIG_PATH}), so there is nothing to migrate.`,
    );
    return 0;
  }
  const answers = readAnswers(app);
  const reader = answers.commit ? releaseReader(kit, answers.commit) : undefined;
  if (!reader) {
    error(
      `${PREFIX} cannot compare the app with the release it was copied from (${answers.commit ?? "no _commit in .copier-answers.yml"}): that release is not in the kit's clone. Nothing was changed. Check that .copier-answers.yml names the release you took, then run the update again.`,
    );
    return 1;
  }
  const { problems, writes, notes, restores } = plan({
    app,
    kit,
    release: reader.read,
    releaseFiles: reader.files,
    answers,
  });
  if (problems.length > 0) {
    error(
      `${PREFIX} stopped before the update. Nothing was changed. ${problems.length} thing(s) need you:`,
    );
    for (const problem of problems) error(`\n- ${problem}`);
    error("\nFix them, commit, and run the update again.");
    return 1;
  }
  applyWrites(app, writes, restores);
  if (writes.size === 0) {
    log(`${PREFIX} nothing to do before the update.`);
    return 0;
  }
  // Copier reads the app's changes from Git's index, so a change made here counts only once it is staged.
  try {
    git(app, ["add", "--", ...writes.keys()]);
  } catch {
    error(
      `${PREFIX} could not stage what it wrote with Git, so the update may not merge it. Run \`git add -A\` in the app and run the update again.`,
    );
    return 1;
  }
  const shown = [...writes.keys()].filter((path) => path !== PENDING_PATH);
  log(`${PREFIX} wrote ${shown.length} file(s): ${shown.sort().join(", ")}.`);
  for (const note of notes) log(`  ${note}`);
  return 0;
}

/** The kit's empty `infra/app.ts`, the only text the migration replaces. */
const KIT_EMPTY_INFRA = "return Effect.succeed({ env: {} });";
const KIT_EMPTY_ROUTES = "export const appRoutes: readonly AppRouteHandler[] = [];";
const KIT_EMPTY_NAVIGATION = "export const appNavigation: readonly PrimaryNavGroup[] = [];";

/** Adds `import { name } from "<from>"` after the last import, and replaces the kit's empty list by one holding it. */
function wireList({ app, file, empty, name, from }) {
  const path = join(app, file);
  const text = readOrUndefined(path);
  if (text === undefined || !text.includes(empty) || text.includes(`${name} }`)) return false;
  const lines = text.split("\n");
  let last = -1;
  lines.forEach((line, index) => {
    if (/^import\b/.test(line) || line.startsWith('} from "')) last = index;
  });
  lines.splice(last + 1, 0, `import { ${name} } from "${from}";`);
  writeFileSync(path, lines.join("\n").replace(empty, empty.replace("[];", `[...${name}];`)));
  return true;
}

export function after({ app, kit, log = console.log, error = console.error }) {
  // `before` leaves this file; without it no migration is in progress and a later update must not be touched.
  const pending = join(app, PENDING_PATH);
  if (!existsSync(pending)) return 0;
  let exit = 0;
  // The converted infra/app.ts, kept aside until Copier has put the kit's empty one in place.
  const stash = readOrUndefined(join(app, STASH_PATH));
  if (stash !== undefined) {
    const current = readOrUndefined(join(app, "infra/app.ts"));
    if (current === stash) {
      // already written
    } else if (
      current === undefined ||
      (current.includes(KIT_EMPTY_INFRA) && !current.includes(MIGRATION_MARKER))
    ) {
      mkdirSync(join(app, "infra"), { recursive: true });
      writeFileSync(join(app, "infra/app.ts"), stash);
      log(`${PREFIX} wrote infra/app.ts from the bindings in cloudflare.config.ts.`);
    } else {
      error(
        `${PREFIX} infra/app.ts is not the kit's empty file, so it was not replaced. Add the bindings in ${STASH_PATH} to it by hand.`,
      );
      exit = 1;
    }
  }
  if (
    existsSync(join(app, ROUTES_STUB_PATH)) &&
    wireList({
      app,
      file: "apps/web/worker/app/routes.ts",
      empty: KIT_EMPTY_ROUTES,
      name: "migratedRoutes",
      from: "./migrated-routes.ts",
    })
  ) {
    log(`${PREFIX} listed migratedRoutes in apps/web/worker/app/routes.ts.`);
  }
  if (
    existsSync(join(app, NAVIGATION_STUB_PATH)) &&
    wireList({
      app,
      file: "apps/web/src/app/navigation.ts",
      empty: KIT_EMPTY_NAVIGATION,
      name: "migratedNavigation",
      from: "./migrated-navigation.ts",
    })
  ) {
    log(`${PREFIX} listed migratedNavigation in apps/web/src/app/navigation.ts.`);
  }
  // The update brings the kit's eval commands and workspace entry; an app has no `evals/` folder, so
  // they go, as `kit:init` removes them from a new app (the upgrade check accepts exactly this absence).
  if (!existsSync(join(app, "evals"))) {
    for (const [file, strip] of [
      ["package.json", withoutKitOnlyScriptLines],
      ["pnpm-workspace.yaml", withoutKitOnlyWorkspaceLine],
    ]) {
      const text = readOrUndefined(join(app, file));
      if (text !== undefined && strip(text) !== text) {
        writeFileSync(join(app, file), strip(text));
        log(
          `${PREFIX} removed the kit's eval commands from ${file}: this app has no evals/ folder.`,
        );
      }
    }
  }
  const manifestText = readOrUndefined(join(app, "kit-app.json"));
  let manifest;
  try {
    manifest = manifestText === undefined ? undefined : JSON.parse(manifestText);
  } catch {
    manifest = undefined;
  }
  if (manifest?.upstream === "tracked") {
    const answers = readAnswers(app);
    const tag = tagFor({ answers, kit });
    if (tag.value && manifest.kit?.tag !== tag.value) {
      manifest.kit.tag = tag.value;
      writeFileSync(join(app, "kit-app.json"), kitAppText(manifest));
      log(`${PREFIX} set kit-app.json kit.tag to ${tag.value}.`);
      if (tag.note) log(`  ${tag.note}`);
    }
  }
  let marked = [];
  try {
    marked = git(app, ["grep", "-lE", "^(<<<<<<<|>>>>>>>) ", "--", ".", ":(exclude)node_modules"])
      .split("\n")
      .filter(Boolean);
  } catch {
    // git grep exits 1 when nothing matches, and 128 outside a repository: neither is a finding.
  }
  let rejects = [];
  try {
    rejects = git(app, ["ls-files", "--others", "--exclude-standard"])
      .split("\n")
      .filter((name) => name.endsWith(".rej"));
  } catch {
    // Not a repository: no list to read.
  }
  if (marked.length > 0 || rejects.length > 0) {
    log(
      `${PREFIX} the update left conflicts to resolve: ${[...marked, ...rejects].join(", ")}. Resolve them, then continue below.`,
    );
  }
  // The migration is done: consume the marker (the update's own merge never keeps it).
  rmSync(pending, { force: true });
  try {
    git(app, ["rm", "--cached", "--quiet", "--ignore-unmatch", "--", PENDING_PATH]);
  } catch {
    // Not a repository, or nothing staged: nothing to unstage.
  }
  log(
    `${PREFIX} next, run \`vp install\`, \`vp run build\` (it regenerates the route tree), \`vp run create-app:sync-template\` and \`vp run ready\`. docs/migrating-to-2.md says what changed and what is yours to do.`,
  );
  return exit;
}

/**
 * The value for kit-app.json `kit.tag`, which must have the shape of a release tag: the tag `_commit` names, else the
 * tag of the kit's snapshot version. When the clone does not have that tag the note says so and names the commit.
 */
export function tagFor({ answers, kit }) {
  const fromAnswers = tagFromCommit(answers.commit);
  // `v2.0.0` is a tag Copier checked out; `v1.2.0-5-gabc1234` has a tag's shape but is a `git describe` of a commit.
  if (fromAnswers && /^v\d+\.\d+\.\d+$/.test(fromAnswers)) return { value: fromAnswers };
  if (fromAnswers) {
    try {
      git(kit, ["show-ref", "--verify", "--quiet", `refs/tags/${fromAnswers}`]);
      return { value: fromAnswers };
    } catch {
      // not a tag: fall through to the release the clone's snapshot names
    }
  }
  const snapshotVersion = readSnapshot(kit)?.kit?.version;
  const value = snapshotVersion ? `v${snapshotVersion}` : undefined;
  if (!value) return { value: undefined };
  try {
    git(kit, ["show-ref", "--verify", "--quiet", `refs/tags/${value}`]);
    return {
      value,
      note: `You updated to ${answers.commit ?? "a commit"}, which is not a release tag. Update to a release tag (copier update --vcs-ref vX.Y.Z): an app takes releases only, and kit:upstream-check fails until _commit is a tag and kit.tag equals it. For now kit.tag holds ${value}, the release the kit's snapshot names.`,
    };
  } catch {
    let commit = "an unknown commit";
    try {
      commit = git(kit, ["rev-parse", "HEAD"]).trim();
    } catch {
      // keep the words above
    }
    return {
      value,
      note: `${value} is not a tag in the kit yet: you updated to the commit ${commit}, which is not a release. Update to a release tag (copier update --vcs-ref vX.Y.Z): an app takes releases only. kit.tag must look like a release tag, so it names the release that commit leads to. Run \`git ls-remote --tags <the kit's address> ${value}\` once the kit publishes it, and update to that tag.`,
    };
  }
}

// This standalone command can run before the app takes the kit's pinned Node.
function legacyEntry() {
  const file = process.argv[1];
  if (!file || file === "-" || !existsSync(file)) return false;
  if (process.execArgv.some((arg) => /^(?:-[ep]|--(?:eval|print)(?:=|$))/.test(arg))) return false;
  return realpathSync(file) === realpathSync(fileURLToPath(import.meta.url));
}

if (import.meta.main ?? legacyEntry()) {
  const [stage, ...rest] = process.argv.slice(2);
  const kitIndex = rest.indexOf("--kit");
  const kit = kitIndex === -1 ? undefined : resolve(rest[kitIndex + 1] ?? "");
  const app = process.cwd();
  if (
    !["before", "after"].includes(stage) ||
    !kit ||
    !statSync(kit, { throwIfNoEntry: false })?.isDirectory()
  ) {
    console.error(`${PREFIX} usage: migrate.mjs before|after --kit <the kit's clone>`);
    process.exit(2);
  }
  try {
    process.exit(stage === "before" ? before({ app, kit }) : after({ app, kit }));
  } catch (caught) {
    console.error(`${PREFIX} ${caught.message}`);
    process.exit(2);
  }
}
