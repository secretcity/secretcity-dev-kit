import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { check } from "./upgrade-fixture.mjs";
import { defaultKitApp, kitAppText, kitSource, normaliseSource } from "./kit-app.mjs";
import {
  buildSnapshot,
  digestOf,
  makeExcluder,
  readExcludes,
  renderSnapshot,
  runKitFiles,
  SNAPSHOT_PATH,
  snapshotFreshness,
} from "./kit-files.mjs";
import { kitRoot, makeApp } from "./upgrade-fixture.mjs";
import { inKit } from "./upgrade-fixture.mjs";

// These tests exercise the kit's own files (copier.yml, the snapshot), so they run in the kit and not in an app made from it.
describe.skipIf(!inKit)("kit tooling", () => {
  const folders = [];
  afterEach(() => {
    for (const folder of folders.splice(0))
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  });

  /** A tiny kit in a Git repository: enough files for the snapshot, the overlay and the kit modes. */
  function tinyKit({ overlay = false } = {}) {
    const root = mkdtempSync(join(tmpdir(), "tiny-kit-"));
    folders.push(root);
    const put = (path, text) => {
      execFileSync("mkdir", ["-p", join(root, path, "..")]);
      writeFileSync(join(root, path), text);
    };
    put(
      "copier.yml",
      "_exclude:\n  - copier.yml\n  - node_modules\n  - \"{% if forge != 'github' %}.github{% endif %}\"\n  - \"{% if forge != 'gitlab' %}.gitlab-ci.yml{% endif %}\"\n",
    );
    put("service.yaml", "id: tiny\nrepository: o/tiny\nforge: github\n");
    put("package.json", `${JSON.stringify({ name: "tiny", version: "1.0.0" })}\n`);
    put("AGENTS.md", "# Tiny\n");
    put("src/a.ts", "export const a = 1;\n");
    // The committed snapshot names the repository: a folder is the kit only when service.yaml agrees.
    put(
      SNAPSHOT_PATH,
      `${JSON.stringify({ schemaVersion: 1, kit: { repository: "https://github.com/o/tiny.git", version: "1.0.0" }, forgeFiles: {}, files: {} })}\n`,
    );
    put(".github/ci.yml", "x\n");
    put(".gitlab-ci.yml", "x\n");
    put("notes/node_modules/skip.js", "x\n");
    execFileSync(
      "git",
      ["-c", "gc.auto=0", "-c", "maintenance.auto=false", "init", "-q", "-b", "main"],
      { cwd: root },
    );
    return root;
  }

  const run = (root, ...argv) => {
    const out = [];
    const err = [];
    const exitCode = runKitFiles({
      root,
      argv,
      env: {},
      write: (line) => out.push(line),
      warn: (line) => err.push(line),
    });
    return { exitCode, out: out.join("\n"), err: err.join("\n") };
  };

  describe("the snapshot", () => {
    test("it holds hashes of normalised text, links, texts for structured files, and the forge files", () => {
      const root = tinyKit();
      const snapshot = buildSnapshot(root);
      expect(Object.keys(snapshot.files)).toEqual([
        ".github/ci.yml",
        ".gitlab-ci.yml",
        "AGENTS.md",
        "package.json",
        "service.yaml",
        "src/a.ts",
      ]);
      expect(snapshot.files["AGENTS.md"].text).toBe("# Tiny\n");
      expect(snapshot.files["src/a.ts"].text).toBeUndefined();
      expect(snapshot.forgeFiles).toEqual({ github: [".github/"], gitlab: [".gitlab-ci.yml"] });
      expect(snapshot.kit).toEqual({
        repository: "https://github.com/o/tiny.git",
        version: "1.0.0",
      });
      expect(digestOf(Buffer.from("a\r\nb\rc\n"))).toBe(digestOf(Buffer.from("a\nb\nc\n")));
      expect(digestOf(Buffer.from([0, 13, 10]))).not.toBe(digestOf(Buffer.from([0, 10])));
    });

    test("it is written one entry per line, sorted, and rewriting it changes nothing", () => {
      const root = tinyKit();
      expect(run(root).exitCode).toBe(0);
      const first = readFileSync(join(root, SNAPSHOT_PATH), "utf8");
      expect(first.endsWith("}\n")).toBe(true);
      expect(first.split("\n").filter((line) => line.startsWith('    "')).length).toBe(6);
      expect(run(root).exitCode).toBe(0);
      expect(readFileSync(join(root, SNAPSHOT_PATH), "utf8")).toBe(first);
      expect(first).toBe(renderSnapshot(buildSnapshot(root)));
    });

    test("a stale snapshot fails the kit's check and --check", async () => {
      const root = tinyKit();
      run(root);
      expect(snapshotFreshness(root).stale).toBe(false);
      writeFileSync(join(root, "src/a.ts"), "export const a = 2;\n");
      expect(snapshotFreshness(root)).toEqual({ stale: true, differences: 1 });
      const result = run(root, "--check");
      expect(result.exitCode).toBe(1);
      expect(result.err).toContain(
        "does not describe this tree (1 file(s) differ). Run vp run kit:files and commit the result.",
      );
      const kit = await check({ root });
      expect(kit.exitCode).toBe(1);
      expect(kit.err).toBe(
        "kit:upstream-check: tooling/kit/kit-files.json does not describe this tree (1 file(s) differ). Run vp run kit:files and commit the result.",
      );
    });

    test("the kit itself passes while its snapshot is current", async () => {
      const root = tinyKit();
      run(root);
      const result = await check({ root });
      expect(result.exitCode).toBe(0);
      expect(result.out).toBe(
        "kit:upstream-check: this is the kit itself (no kit-app.json), and tooling/kit/kit-files.json describes this tree.",
      );
    });

    test("a file name outside the path grammar is refused", () => {
      const root = tinyKit();
      writeFileSync(join(root, "bad name.txt"), "x");
      const result = run(root);
      expect(result.exitCode).toBe(2);
      expect(result.err).toContain("outside the path grammar");
    });

    test("in an app it refuses, and says why", () => {
      const app = makeApp();
      const result = run(app.root);
      app.dispose();
      expect(result.exitCode).toBe(2);
      expect(result.err).toBe(
        "kit:files: refused. The snapshot describes the kit an app was copied from; in an app, rewriting it would bless the app's own edits. It changes only with copier update.",
      );
    });

    test("a folder is the kit only on evidence that deleting the manifest cannot fake", async () => {
      const root = tinyKit();
      expect(run(root).exitCode).toBe(0);
      // GitHub Actions' own repository must be the same one.
      const other = runKitFiles({
        root,
        argv: [],
        env: { GITHUB_REPOSITORY: "o/other" },
        write() {},
        warn() {},
      });
      expect(other).toBe(2);
      const same = runKitFiles({
        root,
        argv: [],
        env: { GITHUB_REPOSITORY: "o/tiny" },
        write() {},
        warn() {},
      });
      expect(same).toBe(0);
      // service.yaml naming another repository than the snapshot: an app that lost its manifest.
      writeFileSync(join(root, "service.yaml"), "id: tiny\nrepository: o/an-app\nforge: github\n");
      const result = run(root);
      expect(result.exitCode).toBe(2);
      expect(result.err).toContain("repository equals the committed snapshot's kit.repository");
      expect((await check({ root })).exitCode).toBe(1);
      // No snapshot at all is no evidence either.
      writeFileSync(join(root, "service.yaml"), "id: tiny\nrepository: o/tiny\nforge: github\n");
      rmSync(join(root, SNAPSHOT_PATH));
      expect(run(root).exitCode).toBe(2);
    });

    test("an unknown argument exits 2", () => {
      expect(run(tinyKit(), "--force").exitCode).toBe(2);
    });
  });

  describe("Copier's exclude patterns", () => {
    test("each forge drops only the other host's root CI and keeps nested test fixtures", () => {
      const { forgeExcluded } = readExcludes(readFileSync(join(kitRoot, "copier.yml"), "utf8"));
      const snapshot = buildSnapshot(kitRoot);
      expect(snapshot.forgeFiles).toEqual({ github: [".github/"], gitlab: [".gitlab-ci.yml"] });
      const paths = Object.keys(snapshot.files);
      const controls = paths.filter((path) => path.includes("/.github/workflows/"));
      expect(controls.length).toBeGreaterThan(0);
      for (const [host, patterns] of Object.entries(forgeExcluded)) {
        const excluded = makeExcluder(patterns);
        const roots = snapshot.forgeFiles[host];
        for (const path of [...paths, "tests/example/.gitlab-ci.yml"]) {
          const hostOnly = roots.some((root) =>
            root.endsWith("/") ? path.startsWith(root) : path === root,
          );
          expect(excluded(path), host + " " + path).toBe(hostOnly);
        }
      }
    });

    test("match the way gitignore-style patterns do", () => {
      const excluded = makeExcluder(
        readExcludes(readFileSync(join(kitRoot, "copier.yml"), "utf8")).plain,
      );
      for (const path of [
        "copier.yml",
        "NOTICE.md",
        "apps/reference/src/x.ts",
        "a/node_modules/b.js",
        "x/dist/y.js",
        "apps/web/.dev.vars",
        "kit-overlay.json",
        ".git/config",
        "pkg/__pycache__/a.pyc",
        "~tmp",
      ]) {
        expect(excluded(path), path).toBe(true);
      }
      for (const path of [
        "AGENTS.md",
        "apps/web/src/main.tsx",
        "docs/dist-notes.md",
        "packages/ui/src/tokens.css",
      ]) {
        expect(excluded(path), path).toBe(false);
      }
    });
  });

  describe("kit:init's manifest", () => {
    test("the default manifest lists the frozen paths and values, in the shape the formatter keeps", () => {
      const text = kitAppText(
        defaultKitApp({ repository: "https://github.com/o/r.git", tag: "v2.0.0" }),
      );
      expect(JSON.parse(text).paths).toHaveLength(12);
      expect(text).toContain('"package.json": ["name", "version"]');
      expect(text.endsWith("}\n")).toBe(true);
    });

    test("the kit's address is normalised, and a local path or a credential is never recorded", () => {
      expect(normaliseSource("gh:o/r")).toBe("https://github.com/o/r.git");
      expect(normaliseSource("gl:team/sub/r")).toBe("https://gitlab.com/team/sub/r.git");
      expect(normaliseSource("git@host.example:o/r.git")).toBe("https://host.example/o/r.git");
      expect(normaliseSource("https://github.com/o/r")).toBe("https://github.com/o/r.git");
      expect(normaliseSource("/Users/me/kit")).toBeUndefined();
      expect(normaliseSource("https://user:token@github.com/o/r.git")).toBeUndefined();
      const snapshot = { kit: { repository: "https://github.com/o/kit.git", version: "2.0.0" } };
      expect(
        kitSource({ answers: { _src_path: "/Users/me/kit", _commit: "abc1234" }, snapshot }),
      ).toMatchObject({
        repository: "https://github.com/o/kit.git",
        tag: "v2.0.0",
      });
      expect(
        kitSource({ answers: { _src_path: "gh:o/r", _commit: "v2.1.0" }, snapshot }),
      ).toMatchObject({
        repository: "https://github.com/o/r.git",
        tag: "v2.1.0",
      });
    });
  });

  describe("an overlay", () => {
    function overlayRepo() {
      const root = tinyKit();
      run(root);
      writeFileSync(
        join(root, "kit-overlay.json"),
        JSON.stringify({
          repository: "acme/kit-overlay",
          core: { tag: "v1.0.0" },
          paths: ["AGENTS.overlay.md"],
          values: {},
          forbidden: [],
        }),
      );
      run(root);
      const git = (...args) =>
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
      git("add", "-A");
      git("commit", "-q", "-m", "kit");
      git("tag", "-a", "v1.0.0", "-m", "release");
      return { root, git };
    }

    test("passes unchanged, and fails on a changed kit file", async () => {
      const { root } = overlayRepo();
      const first = await check({ root });
      expect(first.err).toBe("");
      expect(first.exitCode).toBe(0);
      writeFileSync(join(root, "AGENTS.overlay.md"), "mine\n");
      run(root); // the overlay's snapshot describes its own files too
      expect((await check({ root })).exitCode).toBe(0);
      writeFileSync(join(root, "src/a.ts"), "export const a = 9;\n");
      run(root);
      const result = await check({ root }, ["--json"]);
      expect(result.exitCode).toBe(1);
      expect(JSON.parse(result.out)).toMatchObject({
        mode: "overlay",
        state: "overlay",
        kit: null,
      });
      expect(JSON.parse(result.out).findings[0]).toMatchObject({
        path: "src/a.ts",
        code: "overlay-file-changed",
      });
    });

    test("a tag that is not in the clone is exit 2, and a stale snapshot fails", async () => {
      const { root } = overlayRepo();
      writeFileSync(
        join(root, "kit-overlay.json"),
        JSON.stringify({
          repository: "acme/kit-overlay",
          core: { tag: "v9.9.9" },
          paths: [],
          values: {},
        }),
      );
      expect((await check({ root })).exitCode).toBe(2);
      writeFileSync(
        join(root, "kit-overlay.json"),
        JSON.stringify({
          repository: "acme/kit-overlay",
          core: { tag: "v1.0.0" },
          paths: ["AGENTS.overlay.md"],
          values: {},
        }),
      );
      writeFileSync(join(root, "AGENTS.overlay.md"), "mine\n");
      expect((await check({ root })).exitCode).toBe(1);
    });

    test("kit:overlay-check and kit:upstream-check run the same file", () => {
      const scripts = JSON.parse(readFileSync(join(kitRoot, "package.json"), "utf8")).scripts;
      expect(scripts["kit:overlay-check"]).toBe(scripts["kit:upstream-check"]);
      expect(scripts["kit:upstream-check"]).toBe("node tooling/kit/check-upstream.mjs");
      expect(scripts.ready).toContain("vp run kit:upstream-check");
      expect(scripts.ready).not.toContain("kit:overlay-check");
    });
  });

  test("kit:files, kit:init and the check never touch the rule block", () => {
    const sources = ["kit-files.mjs", "init-app.mjs", "check-upstream.mjs"].map((file) =>
      readFileSync(join(kitRoot, "tooling/kit", file), "utf8"),
    );
    for (const source of sources) expect(source).not.toMatch(/writeFileSync\([^)]*AGENTS\.md/);
  });

  test("the kit's own snapshot describes this tree (run vp run kit:files when it fails)", () => {
    expect(snapshotFreshness(kitRoot)).toEqual({ stale: false, differences: 0 });
  });

  describe("every file in the app's generated list is held by a step of ready", () => {
    // Each step is the command `ready` runs, run in a copy of the kit's files laid out as an app.
    const steps = {
      "tokens:check": ["tooling/design-system/generate-tokens.mjs", "--check"],
      "brand:check": ["tooling/brand/generate-brand.mjs", "--check"],
      "frame:check": ["tooling/kit/sync-frame-settings.mjs", "--check"],
      "create-app:check-template": ["tooling/kit/sync-create-app-template.mjs", "--check"],
    };
    const runStep = (app, step) => {
      try {
        execFileSync("node", steps[step], { cwd: app.root, stdio: "pipe" });
        return 0;
      } catch (error) {
        return error.status ?? 1;
      }
    };
    // What `kit:init` does after it gives the app its own repository: the template follows service.yaml.
    const freshApp = () => {
      const app = makeApp();
      folders.push(app.root);
      for (const folder of ["tooling/kit", "tooling/design-system", "tooling/brand"]) {
        symlinkSync(join(kitRoot, folder, "node_modules"), join(app.root, folder, "node_modules"));
      }
      execFileSync("node", ["tooling/kit/sync-create-app-template.mjs"], {
        cwd: app.root,
        stdio: "pipe",
      });
      return app;
    };
    const cases = [
      ["packages/ui/src/tokens.css", "tokens:check"],
      ["packages/ui/src/tailwind-theme.css", "tokens:check"],
      ["packages/ui/src/color-tokens.ts", "tokens:check"],
      ["apps/web/src/brand.ts", "brand:check"],
      ["apps/web/public/site.webmanifest", "brand:check"],
      ["apps/web/src/frame-settings.ts", "frame:check"],
      ["apps/web/src/assistant-setting.ts", "frame:check"],
      ["packages/create-app/template/app/src/brand.ts", "create-app:check-template"],
      ["apps/web/public/_headers", "kit:upstream-check"],
    ];

    test("the steps pass on an untouched copy", async () => {
      const app = freshApp();
      for (const step of Object.keys(steps)) expect(runStep(app, step), step).toBe(0);
      expect((await check(app)).exitCode).toBe(0);
    });

    test.each(cases)("an edit to %s fails %s", async (file, step) => {
      const app = freshApp();
      app.write(file, `${app.read(file)}\n# edited\n`);
      const exitCode =
        step === "kit:upstream-check" ? (await check(app)).exitCode : runStep(app, step);
      expect(exitCode).not.toBe(0);
    });

    test("every entry of the generated list is covered above, held by the snapshot, or the template's folder", () => {
      const ready = JSON.parse(readFileSync(join(kitRoot, "package.json"), "utf8")).scripts.ready;
      for (const step of [...Object.keys(steps), "kit:upstream-check"]) {
        expect(ready).toContain(step);
      }
    });

    test("a weakened _headers fails the check and says what to do", async () => {
      const app = makeApp();
      folders.push(app.root);
      const path = "apps/web/public/_headers";
      app.write(path, app.read(path).replace("connect-src 'self'", "connect-src *"));
      const result = await check(app);
      expect(result.exitCode).toBe(1);
      expect(result.err).toContain("future kit option, not an edit");
    });
  });
});
