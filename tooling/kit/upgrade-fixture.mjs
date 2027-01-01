// A throwaway app for the upgradability tests: the kit's own files, laid out the way Copier lays them
// out, with the app's manifest and answers file on top. Not a test file; tests import it.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll } from "vite-plus/test";
import { defaultKitApp, kitAppText } from "./kit-app.mjs";
import { buildSnapshot, renderSnapshot, SNAPSHOT_PATH } from "./kit-files.mjs";

export const kitRoot = fileURLToPath(new URL("../../", import.meta.url));
/** True in the kit itself; an app made from it has no copier.yml. */
export const inKit = existsSync(join(kitRoot, "copier.yml"));
export const REPOSITORY = "https://github.com/secretcity/secretcity-dev-kit.git";

let template;

// Each test file has its own module instance. Keep its template for all the tests in that
// file, then release only the directory this instance made, including a partial copy.
afterAll(() => {
  if (template === undefined) return;
  rmSync(template, REMOVE);
  template = undefined;
});

/** One shared copy of the kit's shipped files (read once from this checkout, by its own snapshot). */
function templateFolder() {
  if (template) return template;
  // Described fresh from this checkout, so a test never depends on the committed snapshot being current.
  const snapshot = buildSnapshot(kitRoot);
  template = mkdtempSync(join(tmpdir(), "kit-template-"));
  for (const [path, entry] of Object.entries(snapshot.files)) {
    const target = join(template, path);
    mkdirSync(dirname(target), { recursive: true });
    if (entry.link !== undefined) symlinkSync(readlinkSync(join(kitRoot, path)), target);
    else cpSync(join(kitRoot, path), target);
  }
  writeFileSync(join(template, SNAPSHOT_PATH), renderSnapshot(snapshot));
  rmSync(join(template, ".gitlab-ci.yml"), { force: true });
  return template;
}

export const BASE_ANSWERS =
  "_commit: v1.2.0\n_src_path: gh:secretcity/secretcity-dev-kit\nforge: github\n";

/** A fresh tracked app in a new folder. `commit: true` also commits it (some probes need tracked files). */
export function makeApp({ commit = false, manifest = {}, answers = BASE_ANSWERS } = {}) {
  const root = mkdtempSync(join(tmpdir(), "kit-app-"));
  cpSync(templateFolder(), root, { recursive: true, verbatimSymlinks: true });
  // `kit:init` gives an app its own repository; the snapshot still names the kit's.
  const service = readFileSync(join(root, "service.yaml"), "utf8");
  writeFileSync(
    join(root, "service.yaml"),
    service.replace(/^repository: .+$/m, "repository: example/app-fixture"),
  );
  writeFileSync(join(root, ".copier-answers.yml"), answers);
  writeFileSync(
    join(root, "kit-app.json"),
    kitAppText({ ...defaultKitApp({ repository: REPOSITORY, tag: "v1.2.0" }), ...manifest }),
  );
  git(root, ["init", "-q", "-b", "main"]);
  if (commit) git(root, ["add", "-A"]) && git(root, ["commit", "-q", "-m", "copy"]);
  return {
    root,
    path: (file) => join(root, file),
    read: (file) => readFileSync(join(root, file), "utf8"),
    write(file, text) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    },
    edit(file, from, to) {
      const before = readFileSync(join(root, file), "utf8");
      const after = before.replace(from, to);
      if (after === before) throw new Error(`the edit matched nothing in ${file}`);
      writeFileSync(join(root, file), after);
    },
    remove: (file) => rmSync(join(root, file), REMOVE),
    git: (...args) => git(root, args),
    dispose: () => rmSync(root, REMOVE),
  };
}

/** Removal that survives a straggling process still writing into the folder. */
const REMOVE = { recursive: true, force: true, maxRetries: 5 };

/**
 * The one place the fixtures run git. After a commit git may start a detached `git maintenance` or
 * auto-gc that races the removal of the folder (ENOTEMPTY), so both are switched off here.
 */
function git(root, args) {
  execFileSync(
    "git",
    [
      "-c",
      "gc.auto=0",
      "-c",
      "maintenance.auto=false",
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.test",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: root, stdio: "ignore" },
  );
  return true;
}

/** Runs the checker and captures what it printed. */
export async function check(app, argv = [], env = {}) {
  const { runCheck } = await import("./check-upstream.mjs");
  const out = [];
  const err = [];
  const exitCode = runCheck({
    root: app.root,
    argv,
    env,
    write: (line) => out.push(line),
    warn: (line) => err.push(line),
  });
  return { exitCode, out: out.join("\n"), err: err.join("\n") };
}

export const RECORD = (name = "Sam Example") =>
  `---\ntype: decision\ndescription: "x"\nstatus: accepted\ndate: 2026-12-03\ndeciders: ["${name}"]\nsupersedes: []\ntags: [decision, remove-upgrade-rule]\n---\n\n# Remove the stay-upgradable rule\n\nText.\n`;
export const DETACH_RECORD = (name = "Sam Example") =>
  `---\ntype: decision\ndescription: "x"\nstatus: accepted\ndate: 2026-12-03\ndeciders: ["${name}"]\nsupersedes: []\ntags: [decision, detach-from-kit]\n---\n\n# Detach from the secretcity dev kit\n\nText.\n`;

/** The one-line note `kit:detach` leaves in AGENTS.md in place of the rule block. */
export const DETACH_NOTE = (on = "2026-12-03", record = "decisions/0005-detach-from-kit.md") =>
  `<!-- kit-rule:stay-upgradable:detached --> This app left the secretcity dev kit on ${on} and is now its own standalone repository: it takes no further kit releases. The decision is in ${record}.`;

/**
 * Makes the app standalone the way `kit:detach` leaves it: kit-app.json says so, and the rule block
 * is replaced by the note. Writes no record; returns the record's path.
 */
export function detachApp(
  app,
  { on = "2026-12-03", record = "decisions/0005-detach-from-kit.md" } = {},
) {
  app.write(
    "kit-app.json",
    `${JSON.stringify({ ...JSON.parse(app.read("kit-app.json")), upstream: "standalone", detached: { on, record } }, null, 2)}\n`,
  );
  const agents = app.read("AGENTS.md");
  const begin = agents.indexOf("<!-- kit-rule:stay-upgradable:begin -->");
  const endMarker = "<!-- kit-rule:stay-upgradable:end -->";
  const end = agents.indexOf(endMarker) + endMarker.length;
  app.write("AGENTS.md", `${agents.slice(0, begin)}${DETACH_NOTE(on, record)}${agents.slice(end)}`);
  return record;
}
