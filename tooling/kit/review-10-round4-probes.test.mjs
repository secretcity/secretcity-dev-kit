// Review 10, round 4 probes (closing check): the update guard's comment skipping, and a kill during
// the rollback. Every probe works in a temporary folder: no account, no network, no real Copier.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { parse as parseYaml } from "yaml";
import { runDetach } from "./detach.mjs";
import { inKit, kitRoot, makeApp } from "./upgrade-fixture.mjs";

const APPROVAL = ["--approved-by", "Sam Example", "--reason", "We need our own worker layout."];
const TARGETS = ["kit-app.json", ".copier-answers.yml", "AGENTS.md"];
const detachUrl = new URL("./detach.mjs", import.meta.url).href;
const TRACKED = '{ "upstream": "tracked" }\n';

describe.skipIf(!inKit)("review 10 round 4 probes", () => {
  const apps = [];
  const folders = [];
  const fresh = () => {
    const app = makeApp({ commit: true });
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });
  const status = (app) =>
    execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: app.root,
      encoding: "utf8",
    });
  const runGuard = (answers, manifest = TRACKED) => {
    const [program, ...args] = parseYaml(readFileSync(join(kitRoot, "copier.yml"), "utf8"))
      ._migrations[0].command;
    const folder = mkdtempSync(join(tmpdir(), "kit-guard-r4-"));
    folders.push(folder);
    writeFileSync(join(folder, "kit-app.json"), manifest);
    writeFileSync(join(folder, ".copier-answers.yml"), answers);
    return spawnSync(program, args, { cwd: folder, encoding: "utf8" }).status;
  };

  // Copier reads the answers file with PyYAML, which also breaks lines on a bare CR, U+0085, U+2028
  // and U+2029. The guard splits lines only on LF, so a comment line can carry a real key past it.
  // Before the comment skipping these were refused (the regex's \s matched the break).
  test.each([
    ["a bare CR", "\r"],
    ["U+0085", "\u0085"],
    ["U+2028", " "],
    ["U+2029", " "],
  ])("the comment skipping does not hide _detached: true after %s", (_label, brk) => {
    expect(runGuard(`_commit: v2.0.0\n# note${brk}_detached: true\n`)).toBe(1);
  });

  // A comment after a value is not a comment line, and the documented scope skips only comment lines.
  // The guard fails closed here: a tracked app whose answers mention _detached in a trailing comment is
  // refused. Accepted under the round 3 ruling; this probe pins the behaviour.
  test("a trailing comment that mentions _detached refuses a tracked app (fails closed, as documented)", () => {
    expect(runGuard("_commit: v2.0.0\nforge: github # _detached: true was discussed\n")).toBe(1);
  });

  // These hold at the head and must keep holding.
  test.each([
    [
      "the line kit:detach writes, after Copier's header comment",
      "# Changes here will be overwritten by Copier\n_commit: v2.0.0\n_detached: true\n",
    ],
    ["CRLF line ends", "_commit: v2.0.0\r\n_detached: true\r\n"],
    [
      "a multi-line flow mapping with a comment line",
      "{_commit: v2.0.0,\n# c\n _detached: true}\n",
    ],
    ["the value on the next line, after a comment line", "_detached:\n  # c\n  true\n"],
    ["an explicit key", "? _detached\n: true\n"],
    ["an indented comment line before the key", "_commit: v2.0.0\n   # c\n_detached: true\n"],
    ["a # inside a quoted value before the key", '_commit: "v2 # x"\n_detached: true\n'],
  ])("the guard refuses _detached: true written as %s", (_label, answers) => {
    expect(parseYaml(answers)._detached).toBe(true);
    expect(runGuard(answers)).toBe(1);
  });

  test("a block scalar line that starts with # is text, and a tracked app takes updates", () => {
    expect(runGuard("note: |\n  # _detached: true\n_commit: v2.0.0\n")).toBe(0);
  });

  // A kill during the rollback. Calls are counted as in the round 3 tests: the record (1), three
  // temporaries (2 to 4), then renames. `renameFails` makes that rename throw, so the rollback starts.
  const killAt = (app, target, renameFails) => {
    const code = `
      import * as fs from "node:fs";
      import { runDetach } from ${JSON.stringify(detachUrl)};
      let calls = 0;
      let renames = 0;
      const step = () => { calls += 1; return calls === ${target}; };
      process.exitCode = runDetach({
        root: ${JSON.stringify(app.root)},
        argv: ${JSON.stringify(APPROVAL)},
        now: new Date(2026, 11, 3, 14, 0),
        write() {},
        warn() {},
        fileSystem: {
          mkdirSync: fs.mkdirSync,
          rmSync: fs.rmSync,
          writeFileSync(path, data, options) {
            if (step()) {
              fs.writeFileSync(path, Buffer.from(data).subarray(0, 7));
              process.kill(process.pid, "SIGKILL");
            }
            return fs.writeFileSync(path, data, options);
          },
          renameSync(from, to) {
            renames += 1;
            if (renames === ${renameFails}) throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
            if (step()) process.kill(process.pid, "SIGKILL");
            return fs.renameSync(from, to);
          },
        },
      });`;
    return spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
  };
  const detachedBytes = () => {
    const app = fresh();
    expect(
      runDetach({
        root: app.root,
        argv: APPROVAL,
        now: new Date(2026, 11, 3, 14, 0),
        write() {},
        warn() {},
      }),
    ).toBe(0);
    const bytes = Object.fromEntries(TARGETS.map((path) => [path, readFileSync(app.path(path))]));
    bytes.decisions = readdirSync(app.path("decisions")).sort();
    return bytes;
  };

  // renameFails 2: kit-app.json was renamed; rollback writes (5) and renames (6) it back.
  // renameFails 3: two were renamed; rollback is 7, 8 (kit-app.json) and 9, 10 (.copier-answers.yml).
  test.each([
    [5, 2],
    [6, 2],
    [7, 3],
    [8, 3],
    [9, 3],
    [10, 3],
  ])(
    "a kill at step %i of a rollback (rename %i fails) leaves each file whole, git status shows the debris, a later run writes nothing, and the documented recovery works",
    (step, renameFails) => {
      const after = detachedBytes();
      const app = fresh();
      const before = Object.fromEntries(
        TARGETS.map((path) => [path, readFileSync(app.path(path))]),
      );
      const killed = killAt(app, step, renameFails);
      expect(killed.signal).toBe("SIGKILL");
      for (const path of TARGETS) {
        const now = readFileSync(app.path(path));
        expect(now.equals(before[path]) || now.equals(after[path]), path).toBe(true);
      }
      // The record is always left (the kill comes before the rollback removes it), so the person sees it.
      const debris = status(app);
      expect(debris).not.toBe("");
      // A later run refuses on the dirty tree and changes nothing: a stray .restore- or .tmp- file is not taken in.
      const snapshot = debris;
      const warned = [];
      expect(
        runDetach({
          root: app.root,
          argv: APPROVAL,
          now: new Date(2026, 11, 3, 14, 0),
          write() {},
          warn: (line) => warned.push(line),
        }),
      ).toBe(1);
      // It refuses on the first state check that already changed ("already standalone") or on the dirty tree.
      expect(warned.join("\n")).toMatch(
        /^kit:detach: refused\. (This app is already standalone|Commit or stash)/,
      );
      expect(status(app)).toBe(snapshot);
      // The CHANGELOG's recovery: git restore the tracked files, delete what git status lists.
      app.git("restore", "--", ".");
      for (const line of status(app).split("\n").filter(Boolean)) {
        expect(line.startsWith("??")).toBe(true);
        rmSync(app.path(line.slice(3)), { recursive: true, force: true });
      }
      expect(status(app)).toBe("");
      for (const path of TARGETS)
        expect(readFileSync(app.path(path)).equals(before[path])).toBe(true);
      // Then a fresh detach succeeds and numbers its record as a clean detach does: nothing left over is counted.
      expect(
        runDetach({
          root: app.root,
          argv: APPROVAL,
          now: new Date(2026, 11, 3, 14, 0),
          write() {},
          warn() {},
        }),
      ).toBe(0);
      expect(readdirSync(app.path("decisions")).sort()).toEqual(after.decisions);
      for (const path of TARGETS)
        expect(readFileSync(app.path(path)).equals(after[path]), path).toBe(true);
    },
  );
});
