// The round 3 review probes for kit:detach, kept as tests. Every probe works in a temporary folder: no account, no network, no real Copier.
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { parse as parseYaml } from "yaml";
import { runDetach } from "./detach.mjs";
import { check, inKit, kitRoot, makeApp } from "./upgrade-fixture.mjs";

const APPROVAL = ["--approved-by", "Sam Example", "--reason", "We need our own worker layout."];
const TARGETS = ["kit-app.json", ".copier-answers.yml", "AGENTS.md"];
const detachUrl = new URL("./detach.mjs", import.meta.url).href;

describe.skipIf(!inKit)("review 10 round 3 probes", () => {
  const apps = [];
  const folders = [];
  const fresh = (options = {}) => {
    const app = makeApp({ commit: true, ...options });
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });
  const run = (app, argv = APPROVAL, now = new Date(2026, 11, 3, 14, 0)) => {
    const out = [];
    const err = [];
    let exitCode;
    try {
      exitCode = runDetach({
        root: app.root,
        argv,
        now,
        write: (line) => out.push(line),
        warn: (line) => err.push(line),
      });
    } catch (error) {
      exitCode = `threw: ${error.message}`;
    }
    return { exitCode, out: out.join("\n"), err: err.join("\n") };
  };
  const status = (app) =>
    execFileSync("git", ["status", "--porcelain", "--untracked-files=all"], {
      cwd: app.root,
      encoding: "utf8",
    });

  // The guard, run the way Copier runs it (no shell, in the app's folder).
  const guard = () => parseYaml(readFileSync(join(kitRoot, "copier.yml"), "utf8"))._migrations[0];
  const runGuard = (files) => {
    const folder = mkdtempSync(join(tmpdir(), "kit-guard-r3-"));
    folders.push(folder);
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    const [program, ...args] = guard().command;
    return spawnSync(program, args, { cwd: folder, encoding: "utf8" }).status;
  };
  const TRACKED = '{ "upstream": "tracked" }\n';

  // A fresh copy has no copier.yml (copier.yml excludes itself). Its `vp run ready` runs every test file.
  test("the update-guard test file loads in a copy, which has no copier.yml", () => {
    const copy = mkdtempSync(join(tmpdir(), "kit-copy-r3-"));
    folders.push(copy);
    mkdirSync(join(copy, "tooling"));
    for (const name of readdirSync(kitRoot)) {
      if (["copier.yml", "tooling", ".git"].includes(name)) continue;
      symlinkSync(join(kitRoot, name), join(copy, name));
    }
    for (const name of readdirSync(join(kitRoot, "tooling"))) {
      if (name !== "kit") symlinkSync(join(kitRoot, "tooling", name), join(copy, "tooling", name));
    }
    cpSync(join(kitRoot, "tooling/kit"), join(copy, "tooling/kit"), {
      recursive: true,
      verbatimSymlinks: true,
    });
    const result = spawnSync("vp", ["test", "run", "update-guard.test.mjs"], {
      cwd: join(copy, "tooling/kit"),
      encoding: "utf8",
    });
    expect(`${result.stdout}${result.stderr}`).not.toContain("ENOENT");
    expect(result.status).toBe(0);
  }, 120_000);

  test("the guard has no Jinja delimiters, so Copier renders it unchanged", () => {
    const text = JSON.stringify(guard().command);
    for (const opener of ["{{", "{%", "{#"]) expect(text).not.toContain(opener);
  });

  test("the guard refuses a manifest with a byte order mark", () => {
    expect(runGuard({ "kit-app.json": '﻿{\n  "upstream": "standalone"\n}\n' })).toBe(1);
  });

  // kit-app.json is the marker. The answers file is matched for the line kit:detach writes and the plain
  // YAML booleans; other YAML forms are not matched (copier.yml and docs/upgrades.md say so).
  test.each([
    ["true", "_detached: true\n"],
    ["yes", "_detached: yes\n"],
    ["a quoted true", '_detached: "true"\n'],
    ["True", "_detached: True\n"],
  ])("the guard reads _detached written as %s", (_label, line) => {
    expect(
      runGuard({ "kit-app.json": TRACKED, ".copier-answers.yml": `_commit: v2.0.0\n${line}` }),
    ).toBe(1);
  });

  test.each([
    ["a quoted key", '_commit: v2.0.0\n"_detached": true\n'],
    ["a !!bool tag", "_commit: v2.0.0\n_detached: !!bool true\n"],
    ["an alias", "_commit: v2.0.0\n_flag: &f true\n_detached: *f\n"],
  ])(
    "the guard does not match _detached: true written with %s; kit-app.json covers it",
    (_label, answers) => {
      expect(runGuard({ "kit-app.json": TRACKED, ".copier-answers.yml": answers })).toBe(0);
      expect(
        runGuard({
          "kit-app.json": '{ "upstream": "standalone" }\n',
          ".copier-answers.yml": answers,
        }),
      ).toBe(1);
    },
  );

  test("the guard lets a tracked app through when only a comment mentions _detached", () => {
    const answers =
      "_commit: v2.0.0\n# _detached: true was discussed and not done\nforge: github\n";
    expect(runGuard({ "kit-app.json": TRACKED, ".copier-answers.yml": answers })).toBe(0);
  });

  // Refusals
  test("a regular file named decisions gives a refusal line, not an exception", () => {
    const app = fresh();
    app.remove("decisions");
    app.write("decisions", "not a folder\n");
    app.git("add", "-A");
    app.git("commit", "-qm", "decisions is a file");
    const result = run(app);
    expect(result.exitCode).toBe(1);
    expect(result.err).toMatch(/^kit:detach: refused\./);
    expect(status(app)).toBe("");
  });

  test.each([
    ["year 999", new Date(999, 0, 1)],
    ["an invalid date", new Date(Number.NaN)],
  ])("a clock that reads %s is refused and nothing is written", (_label, now) => {
    const app = fresh();
    const result = run(app, APPROVAL, now);
    expect(result.exitCode).toBe(1);
    expect(status(app)).toBe("");
  });

  // SIGKILL. No code in the process runs after a kill, so these probes ask only what the design can
  // promise: every file is either as it was or as the detach writes it, and a half-detached tree does
  // not pass the check.
  const killAt = (app, target, half = false, renameFails = 0) => {
    const code = `
      import * as fs from "node:fs";
      import { runDetach } from ${JSON.stringify(detachUrl)};
      let calls = 0;
      let renames = 0;
      const step = () => { calls += 1; return calls === ${target}; };
      const fileSystem = {
        mkdirSync: fs.mkdirSync,
        rmSync: fs.rmSync,
        writeFileSync(path, data, options) {
          if (step()) {
            if (${half}) fs.writeFileSync(path, Buffer.from(data).subarray(0, 7));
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
      };
      process.exitCode = runDetach({
        root: ${JSON.stringify(app.root)},
        argv: ${JSON.stringify(APPROVAL)},
        now: new Date(2026, 11, 3, 14, 0),
        write() {},
        warn() {},
        fileSystem,
      });`;
    return spawnSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8" });
  };
  const finalBytes = () => {
    const app = fresh();
    expect(run(app).exitCode).toBe(0);
    return Object.fromEntries(TARGETS.map((path) => [path, readFileSync(app.path(path))]));
  };

  test.each([1, 2, 3, 4, 5, 6, 7])(
    "a kill before step %i leaves each file whole, and a half detach fails the check",
    async (step) => {
      const after = finalBytes();
      const app = fresh();
      const before = Object.fromEntries(
        TARGETS.map((path) => [path, readFileSync(app.path(path))]),
      );
      const result = killAt(app, step, true);
      expect(result.signal).toBe("SIGKILL");
      const changed = TARGETS.filter((path) => {
        const now = readFileSync(app.path(path));
        expect(now.equals(before[path]) || now.equals(after[path])).toBe(true);
        return !now.equals(before[path]);
      });
      if (changed.length > 0 && changed.length < TARGETS.length) {
        expect((await check(app)).exitCode).not.toBe(0);
      }
    },
  );

  test("a kill while a failed detach is being rolled back leaves each file whole", () => {
    const after = finalBytes();
    const app = fresh();
    const before = Object.fromEntries(TARGETS.map((path) => [path, readFileSync(app.path(path))]));
    // Steps 1 to 4 are the record and three temporaries, 5 and 6 the first two renames. The third
    // rename fails, so the two files are put back with writeFileSync; step 7, the first of those, is
    // cut short by the kill.
    const result = killAt(app, 7, true, 3);
    expect(result.signal).toBe("SIGKILL");
    for (const path of TARGETS) {
      const now = readFileSync(app.path(path));
      expect(now.equals(before[path]) || now.equals(after[path])).toBe(true);
    }
  });
});
