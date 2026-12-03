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

  const migrations = parse(readFileSync(join(kitRoot, "copier.yml"), "utf8"))._migrations;
  const guard = migrations.find((entry) => entry.version === "v2.0.0");
  const run = (folder) => {
    const [program, ...args] = guard.command;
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

  test("it refuses on _detached: true alone, and on a manifest it cannot parse", () => {
    expect(run(app({ ".copier-answers.yml": "_commit: v1.2.0\n_detached: true\n" })).exitCode).toBe(
      1,
    );
    expect(run(app({ "kit-app.json": '{ "upstream": "standalone", ' })).exitCode).toBe(1);
  });

  test("it lets a tracked app, a copy with no manifest and `_detached: false` through", () => {
    expect(run(app({ "kit-app.json": '{ "upstream": "tracked" }' })).exitCode).toBe(0);
    expect(run(app({ "README.md": "x" })).exitCode).toBe(0);
    expect(run(app({ ".copier-answers.yml": "_detached: false\n" })).exitCode).toBe(0);
  });

  test("a release adds its own entry, so an update to it stops a detached app", () => {
    const { version } = JSON.parse(readFileSync(join(kitRoot, "package.json"), "utf8"));
    if (Number(version.split(".")[0]) >= 2) {
      expect(migrations.map((entry) => entry.version)).toContain(`v${version}`);
    }
    for (const entry of migrations) expect(entry.command).toEqual(guard.command);
  });
});
