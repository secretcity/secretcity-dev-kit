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
import { defaultKitApp, kitAppText } from "./kit-app.mjs";
import { buildSnapshot, renderSnapshot, SNAPSHOT_PATH } from "./kit-files.mjs";

export const kitRoot = fileURLToPath(new URL("../../", import.meta.url));
/** True in the kit itself; an app made from it has no copier.yml. */
export const inKit = existsSync(join(kitRoot, "copier.yml"));
export const REPOSITORY = "https://github.com/secretcity/secretcity-dev-kit.git";

let template;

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
  writeFileSync(join(root, ".copier-answers.yml"), answers);
  writeFileSync(
    join(root, "kit-app.json"),
    kitAppText({ ...defaultKitApp({ repository: REPOSITORY, tag: "v1.2.0" }), ...manifest }),
  );
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root });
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
    remove: (file) => rmSync(join(root, file), { recursive: true, force: true }),
    git: (...args) => git(root, args),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  };
}

function git(root, args) {
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false", ...args],
    { cwd: root, stdio: "ignore" },
  );
  return true;
}

/** Runs the checker and captures what it printed. */
export async function check(app, argv = []) {
  const { runCheck } = await import("./check-upstream.mjs");
  const out = [];
  const err = [];
  const exitCode = runCheck({
    root: app.root,
    argv,
    write: (line) => out.push(line),
    warn: (line) => err.push(line),
  });
  return { exitCode, out: out.join("\n"), err: err.join("\n") };
}

export const RECORD = (name = "Sam Example") =>
  `---\ntype: decision\ndescription: "x"\nstatus: accepted\ndate: 2026-12-03\ndeciders: ["${name}"]\nsupersedes: []\ntags: [decision, remove-upgrade-rule]\n---\n\n# Remove the stay-upgradable rule\n\nText.\n`;
export const DETACH_RECORD = (name = "Sam Example") =>
  `---\ntype: decision\ndescription: "x"\nstatus: accepted\ndate: 2026-12-03\ndeciders: ["${name}"]\nsupersedes: []\ntags: [decision, detach-from-kit]\n---\n\n# Detach from the secretcity dev kit\n\nText.\n`;
