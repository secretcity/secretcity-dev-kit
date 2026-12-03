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
import {
  CONFIG_PATH,
  classifyConfig,
  MIGRATION_MARKER,
  parseConfig,
  renderInfraApp,
} from "./config-conversion.mjs";
import { DEMO_COPY_FOLDER, DEMO_FILES } from "./demo-files.mjs";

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
  "infra/app.ts",
  "kit-app.json",
  "AGENTS.app.md",
  NOTES_PATH,
];

/**
 * Kit files whose 1.x form an app may have edited, and where the same change goes in 2.0. When the
 * app's text differs from the release's, the migration refuses: moving code between files is the
 * person's call.
 */
export const MOVED_FILES = [
  {
    path: "apps/web/worker/entry.ts",
    before:
      "put your handler in a new file of your own, such as apps/web/worker/app/<name>.ts, that exports an `AppRouteHandler`",
    after:
      "list it in `appRoutes` in apps/web/worker/app/routes.ts (a tool goes in `appTools` in apps/web/worker/app/tools.ts). Type the route's environment as `Env` from `../types.ts` to use a binding of your own",
  },
  {
    path: "apps/web/worker/types.ts",
    before:
      "nothing to move: your bindings are converted to infra/app.ts from cloudflare.config.ts",
    after:
      "nothing: the Worker's `Env` is inferred from the stack in 2.0, so a binding returned in `env` by infra/app.ts is typed without a declaration",
  },
  {
    path: "apps/web/src/lib/navigation.ts",
    before:
      "put your entries in a new file of your own, such as apps/web/src/app/<name>-navigation.ts, that exports them",
    after:
      "spread them into `appNavigation` in apps/web/src/app/navigation.ts, which the rail merges above the Administration group",
  },
  {
    path: "apps/web/src/style.css",
    before: "put your styles in a new file of your own, such as apps/web/src/app/<name>.css",
    after: "import it from apps/web/src/app/app.css, which 2.0's style.css imports last",
  },
  {
    path: "apps/web/src/routes/index.tsx",
    before: "put your page in a component in a new file under apps/web/src/app/",
    after: "import it from 2.0's starter `index` route",
  },
  {
    path: "alchemy.run.ts",
    before:
      "nothing to move for a binding named in cloudflare.config.ts: the migration writes it to infra/app.ts. Note any other resource you declared here",
    after: "declare each of those in infra/app.ts and return it in `env`",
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

/** Rewrites each relative specifier of `text`, a file now at `from`, through `target(oldPath) => newPath`. */
export function rewriteSpecifiers({ text, oldFile, newFile, target }) {
  return text.replace(SPECIFIER, (whole, lead, quote, spec) => {
    if (!spec.startsWith(".")) return whole;
    const resolved = posix.normalize(posix.join(posix.dirname(oldFile), spec));
    const moved = target(resolved);
    const newTarget = moved ?? resolved;
    if (moved === undefined && oldFile === newFile) return whole;
    let relative = posix.relative(posix.dirname(newFile), newTarget);
    if (!relative.startsWith(".")) relative = `./${relative}`;
    return `${lead}${quote}${relative}${quote}`;
  });
}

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

  // 1. Kit files the app edited that 2.0 moves.
  for (const moved of MOVED_FILES) {
    const current = readApp(moved.path);
    const kitText = release(moved.path);
    if (current === undefined || kitText === undefined || sameAsRelease(moved.path)) continue;
    const where = answers.commit
      ? ` (its text is in the kit at ${(normaliseSource(answers.source) ?? "").replace(/\.git$/, "")}/blob/${answers.commit}/${moved.path}, with ${kitId ?? "the kit's id"} replaced by ${appId ?? "your app id"} where it appears)`
      : "";
    problems.push(
      `${moved.path}: you changed it, and 2.0 keeps that change in a different place. (1) Before the update: ${moved.before}. (2) Put ${moved.path} back as the release you copied ships it${where}. (3) After the update: ${moved.after}. Then run the update again.${diffOf(identity(kitText), current)}`,
    );
  }

  // 2. The demo files the app imports.
  const demoSet = new Set(DEMO_FILES.map((file) => `${SRC}/${file}`));
  const appDemo = (path) =>
    EXTENSIONS.map((ext) => `${path}${ext}`).find((candidate) => demoSet.has(candidate));
  const roots = [];
  for (const file of [...walk(app, SRC), ...walk(app, "apps/web/worker")]) {
    if (demoSet.has(file) || file.startsWith(`${DEMO_COPY_FOLDER}/`)) continue;
    if (GENERATED_OUTPUTS.some((entry) => file === entry || file.startsWith(entry))) continue;
    const text = readApp(file);
    if (releaseFiles.has(file) && sameAsRelease(file)) continue; // the kit's own file: the update replaces it
    const imports = relativeSpecifiers(text).map((spec) =>
      appDemo(posix.normalize(posix.join(posix.dirname(file), spec))),
    );
    if (imports.some((demo) => demo !== undefined && existsSync(join(app, demo)))) roots.push(file);
  }
  const toCopy = new Set();
  const queue = [];
  for (const root of roots) {
    for (const spec of relativeSpecifiers(readApp(root))) {
      const demo = appDemo(posix.normalize(posix.join(posix.dirname(root), spec)));
      if (demo && existsSync(join(app, demo))) queue.push(demo);
    }
  }
  while (queue.length > 0) {
    const file = queue.pop();
    if (toCopy.has(file)) continue;
    toCopy.add(file);
    for (const spec of relativeSpecifiers(readApp(file))) {
      const demo = appDemo(posix.normalize(posix.join(posix.dirname(file), spec)));
      if (demo && existsSync(join(app, demo))) queue.push(demo);
    }
  }
  const newPath = (file) => `${DEMO_COPY_FOLDER}/${file.slice(SRC.length + 1)}`;
  const target = (oldPath) => {
    const demo = appDemo(oldPath);
    if (!demo || !toCopy.has(demo)) return undefined;
    const suffix = demo.slice(oldPath.length);
    const copy = newPath(demo);
    return suffix === "" ? copy : copy.slice(0, -suffix.length);
  };
  const stage = (path, text) => {
    const existing = readApp(path);
    if (existing === text) return;
    writes.set(path, text);
  };
  for (const file of [...toCopy].sort()) {
    const copy = newPath(file);
    const text = rewriteSpecifiers({ text: readApp(file), oldFile: file, newFile: copy, target });
    const existing = readApp(copy);
    if (existing !== undefined && existing !== text) {
      problems.push(
        `${copy}: it exists and is not the copy of ${file} the migration would write. Move it aside, or delete it if it is a stale copy, and run the update again. Nothing was changed.`,
      );
      continue;
    }
    stage(copy, text);
  }
  for (const root of roots) {
    stage(root, rewriteSpecifiers({ text: readApp(root), oldFile: root, newFile: root, target }));
  }
  if (toCopy.size > 0) {
    notes.push(
      `Copied ${toCopy.size} demo file(s) the app imports into ${DEMO_COPY_FOLDER}/ and pointed ${roots.length} app file(s) at the copies: ${[
        ...toCopy,
      ]
        .sort()
        .map((f) => f.slice(SRC.length + 1))
        .join(
          ", ",
        )}. The originals are not deleted here: the update removes the ones the 2.0 kit no longer ships. Pages like these now live at the kit's reference site, so a copy can be deleted once the app no longer needs it.`,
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

  // The app's own files in folders 2.0 gives to the kit (`pages/`, `lib/`, `components/`): they stay where they
  // are, and `kit:upstream-check` fails on them until they move to a folder the app owns.
  const outside = [...walk(app, SRC), ...walk(app, "apps/web/worker")]
    .filter(
      (file) =>
        !releaseFiles.has(file) &&
        !demoSet.has(file) &&
        !file.startsWith(`${SRC}/routes/`) &&
        !file.startsWith(`${SRC}/app/`) &&
        !file.startsWith("apps/web/worker/app/") &&
        !GENERATED_OUTPUTS.includes(file),
    )
    .sort((a, b) => a.localeCompare(b));
  if (outside.length > 0) {
    notes.push(
      `These files are yours but sit in folders 2.0 gives to the kit: ${outside.join(", ")}. The update leaves them alone, and \`vp run kit:upstream-check\` fails on them until you move each one to \`apps/web/src/app/\` (or a route to \`apps/web/src/routes/\`, a Worker file to \`apps/web/worker/app/\`) and fix its imports.`,
    );
  }

  // 3. The bindings the app added to cloudflare.config.ts.
  const currentConfig = readApp(CONFIG_PATH);
  const releaseConfig = release(CONFIG_PATH);
  if (currentConfig !== undefined && releaseConfig !== undefined) {
    // The release's config with the app's id, or as shipped (an earlier run puts an untouched one back).
    const attempts = [identity(releaseConfig), releaseConfig].map((text) =>
      classifyConfig({ current: parseConfig(currentConfig), release: parseConfig(text) }),
    );
    const { converted, problems: configProblems } =
      attempts.find((attempt) => attempt.problems.length === 0) ?? attempts[0];
    problems.push(...configProblems);
    if (converted.length > 0 && configProblems.length === 0) {
      const text = renderInfraApp(converted);
      const existing = readApp("infra/app.ts");
      if (existing !== undefined && existing !== text && !existing.includes(MIGRATION_MARKER)) {
        problems.push(
          `infra/app.ts: it exists and the migration did not write it, so it cannot add ${converted.map((c) => c.name).join(", ")} to it. Add each binding from ${CONFIG_PATH} to it by hand (context.secret("NAME") for a secret, a Cloudflare resource, or a plain string, returned in \`env\`), delete those entries from ${CONFIG_PATH}, and run the update again.`,
        );
      } else {
        stage(STASH_PATH, text);
        notes.push(
          `Converted ${converted.length} binding(s) from ${CONFIG_PATH}; the update then writes them to infra/app.ts (the converted file is also kept at ${STASH_PATH}): ${converted.map((c) => `${c.name} (${c.kind})`).join(", ")}. ${converted.some((c) => c.kind === "secret") ? "A secret is read from the environment of the person who runs the plan or deploy (export it under the same name; a value set with \`cf workers secrets bulk\` is not carried over, because Alchemy uploads the Worker with only the bindings the stack declares). " : ""}Run \`vp run infra:plan\` before anyone applies, and check that every resource that already exists is adopted and none is created a second time or destroyed.`,
        );
      }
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
      const tag =
        tagFromCommit(answers.commit) ??
        (snapshot?.kit?.version ? `v${snapshot.kit.version}` : undefined);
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
  if (readApp("AGENTS.app.md") === undefined) {
    const name =
      /^ {2}name:\s*"?(.+?)"?\s*$/m.exec(readApp("service.yaml") ?? "")?.[1] ?? appId ?? "This app";
    stage(
      "AGENTS.app.md",
      `# ${name}: rules for agents\n\nThis app's own rules for agents. They add to AGENTS.md and never weaken it.\n`,
    );
  }

  // The formatter re-wraps a line once the app's id is shorter than the kit's, so layout and trailing commas are not compared.
  const layoutless = (text) => text.replace(/\s+/g, "").replace(/,(?=[)\]}])/g, "");
  const sameButForId = (a, b) => layoutless(a) === layoutless(b);

  // 5. Kit files that differ from the release only by the app's id (`kit:init` wrote it), and generated
  // outputs: put back as the release ships them, so the update merges them cleanly. Nothing of the app's own is lost.
  const restores = new Set();
  for (const path of [...releaseFiles].sort()) {
    const current = readApp(path);
    const kitText = release(path);
    if (current === undefined || kitText === undefined || current === kitText) continue;
    const generated = GENERATED_OUTPUTS.some((entry) => path === entry || path.startsWith(entry));
    if (generated || (sameButForId(identity(kitText), current) && path !== "service.yaml")) {
      restores.add(path);
      writes.set(path, kitText);
    }
  }
  if (restores.size > 0) {
    notes.push(
      `Put ${restores.size} file(s) back as the release ships them so the update merges them without conflict: ${[...restores].join(", ")}. They are the kit's generated outputs or carried only the app's id. After the update, run \`vp run build\` (it regenerates the route tree) and \`vp run create-app:sync-template\`.`,
    );
  }

  if (problems.length === 0 && writes.size > 0 && readApp(NOTES_PATH) === undefined) {
    stage(NOTES_PATH, renderNotes(notes));
  }
  return { problems, writes, notes, restores };
}

function diffOf(releaseText, currentText) {
  const folder = mkdtempSync(join(tmpdir(), "kit-migrate-"));
  try {
    writeFileSync(join(folder, "release"), releaseText);
    writeFileSync(join(folder, "yours"), currentText);
    let out = "";
    try {
      execFileSync("git", ["diff", "--no-index", "--no-color", "--unified=1", "release", "yours"], {
        cwd: folder,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
    } catch (error) {
      out = error.stdout ?? "";
    }
    const lines = out
      .split("\n")
      .filter((line) => /^[+-][^+-]|^@@/.test(line))
      .slice(0, 30);
    return lines.length > 0
      ? `\n  Your change from the release:\n${lines.map((line) => `    ${line}`).join("\n")}`
      : "";
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function renderNotes(notes) {
  return [
    "# Migrating this app from kit 1.x to 2.0",
    "",
    "The kit's migration wrote this when you ran `copier update`. It lists what it changed, so you can check it.",
    "",
    ...notes.map((note) => `- ${note}`),
    "",
    "Next: run `vp install`, then `vp run ready`. If the update left conflict markers, `ready` fails until they are resolved.",
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// Running

function applyWrites(app, writes, restores = new Set()) {
  for (const [path] of writes) {
    if (!restores.has(path) && !allowedWrite(app, path))
      throw new Error(
        `refusing to write ${path}: it is outside the places the migration may write`,
      );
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
    error("\nFix them, commit, and run the update again: it is safe to run as often as you like.");
    return 1;
  }
  applyWrites(app, writes, restores);
  // Copier reads the app's changes from Git's index, so a change made here counts only once it is staged.
  if (writes.size > 0) {
    try {
      git(app, ["add", "--", ...writes.keys()]);
    } catch {
      error(
        `${PREFIX} could not stage what it wrote with Git, so the update may not merge it. Run \`git add -A\` in the app and run the update again.`,
      );
      return 1;
    }
  }
  if (writes.size === 0) log(`${PREFIX} nothing to do before the update.`);
  else {
    log(`${PREFIX} wrote ${writes.size} file(s): ${[...writes.keys()].sort().join(", ")}.`);
    for (const note of notes) log(`  ${note}`);
  }
  return 0;
}

/** The kit's empty `infra/app.ts`, the only text the migration replaces. */
const KIT_EMPTY_INFRA = "return Effect.succeed({ env: {} });";

export function after({ app, log = console.log, error = console.error }) {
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
  const manifestText = readOrUndefined(join(app, "kit-app.json"));
  let manifest;
  try {
    manifest = manifestText === undefined ? undefined : JSON.parse(manifestText);
  } catch {
    manifest = undefined;
  }
  if (manifest?.upstream === "tracked") {
    const answers = readAnswers(app);
    const snapshot = readSnapshot(app);
    const tag =
      tagFromCommit(answers.commit) ??
      (snapshot?.kit?.version ? `v${snapshot.kit.version}` : undefined);
    if (tag && manifest.kit?.tag !== tag) {
      manifest.kit.tag = tag;
      writeFileSync(join(app, "kit-app.json"), kitAppText(manifest));
      log(`${PREFIX} set kit-app.json kit.tag to ${tag}.`);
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
  if (manifest !== undefined || stash !== undefined) {
    log(
      `${PREFIX} next, run \`vp install\`, \`vp run build\` (it regenerates the route tree), \`vp run create-app:sync-template\` and \`vp run ready\`. docs/migrating-to-2.md says what changed and what is yours to do.`,
    );
  }
  return exit;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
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
    process.exit(stage === "before" ? before({ app, kit }) : after({ app }));
  } catch (caught) {
    console.error(`${PREFIX} ${caught.message}`);
    process.exit(2);
  }
}
