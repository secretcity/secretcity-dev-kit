import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { parse } from "yaml";
import { inKit, kitRoot } from "./upgrade-fixture.mjs";

// The guard in copier.yml runs inside Copier, in the app, before an update writes anything. These tests run
// its command the way Copier does (no shell, in the app's folder). The rehearsal with a real `copier update`
// is logged beside the pull request. They read copier.yml, which only the kit has.
describe.skipIf(!inKit)("copier update guard", () => {
  const folders = [];
  const app = (files) => {
    const folder = mkdtempSync(join(tmpdir(), "kit-guard-"));
    folders.push(folder);
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(folder, name, ".."), { recursive: true });
      writeFileSync(join(folder, name), text);
    }
    return folder;
  };
  afterEach(() => {
    for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
  });

  // Read when a test runs: a copy made by Copier has no copier.yml (it excludes itself), and its
  // `ready` still loads this file.
  const guardEntry = () => parse(readFileSync(join(kitRoot, "copier.yml"), "utf8"))._migrations[0];
  const run = (folder) => {
    const [program, ...args] = guardEntry().command;
    try {
      execFileSync(program, args, {
        cwd: folder,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { exitCode: 0, err: "" };
    } catch (error) {
      return { exitCode: error.status, err: error.stderr };
    }
  };

  test("it runs before Copier writes anything, with no shell", () => {
    const guard = guardEntry();
    expect(guard.when).toBe("{{ _stage == 'before' }}");
    expect(Array.isArray(guard.command)).toBe(true);
    expect(guard.command[0]).toBe("node");
  });

  test("it refuses a standalone app with one plain line", () => {
    const result = run(app({ "kit-app.json": '{\n  "upstream": "standalone"\n}\n' }));
    expect(result.exitCode).toBe(1);
    expect(result.err.trim().split("\n")).toEqual([
      "copier update refused: this app was detached from the secretcity dev kit, so it takes no kit releases. Its decision record is in decisions/.",
    ]);
  });

  test.each([
    ["_detached: True\n"],
    ["_detached: TRUE\n"],
    ['_detached: "true"\n'],
    ["_detached: 'yes'\n"],
    ["_detached: on   # kept\n"],
    ["_commit: v2.0.0\n{ _detached: true }\n"],
    ["_commit: v2.0.0\n_detached: true\n"],
  ])("it refuses an answers file that says %j", (answers) => {
    expect(run(app({ ".copier-answers.yml": answers })).exitCode).toBe(1);
  });

  test.each([
    ['{ "upstream": "standalone" }'],
    ['{ "upstream": "stand\\u0061lone" }'],
    ['{ "upstream":\n "Standalone" }'],
    ['{ "upstream": "standalone", '],
  ])("it refuses a manifest that says standalone in any spelling: %j", (manifest) => {
    expect(run(app({ "kit-app.json": manifest })).exitCode).toBe(1);
  });

  test("it lets a tracked app, a copy with no manifest and `_detached: false` through", () => {
    expect(run(app({ "kit-app.json": '{ "upstream": "tracked" }' })).exitCode).toBe(0);
    expect(run(app({ "README.md": "x" })).exitCode).toBe(0);
    expect(run(app({ ".copier-answers.yml": "_detached: false\n" })).exitCode).toBe(0);
    expect(
      run(app({ ".copier-answers.yml": "_detached: no\nnote: _detached is a flag\n" })).exitCode,
    ).toBe(0);
  });

  test("it has no version, so Copier runs it on every update, whatever the target", () => {
    const migrations = parse(readFileSync(join(kitRoot, "copier.yml"), "utf8"))._migrations;
    const guard = migrations[0];
    // The guard comes first; the 1.x to 2.0 migration's two stages follow it (migrate/migrate.test.mjs).
    expect(migrations).toHaveLength(3);
    expect(JSON.stringify(migrations.slice(1))).toContain("tooling/kit/migrate/migrate.mjs");
    expect("version" in guard).toBe(false);
  });
});
