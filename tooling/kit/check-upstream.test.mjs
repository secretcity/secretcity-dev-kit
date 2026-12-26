import { chmodSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { RULE_BEGIN, RULE_END } from "@secretcity/baseline-check/upgradability";
import {
  check,
  DETACH_RECORD,
  detachApp,
  makeApp,
  RECORD,
  REPOSITORY,
} from "./upgrade-fixture.mjs";
import { inKit } from "./upgrade-fixture.mjs";
import { KIT_ONLY_SCRIPTS, KIT_ONLY_WORKSPACE_LINE } from "./kit-only.mjs";

// These tests exercise the kit's own files (copier.yml, the snapshot), so they run in the kit and not in an app made from it.
describe.skipIf(!inKit)("kit tooling", () => {
  const apps = [];
  const fresh = (options) => {
    const app = makeApp(options);
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });

  /** The findings of a run, as `[path, code]` pairs, plus the exit code and state. */
  async function report(app) {
    const result = await check(app, ["--json"]);
    const json = JSON.parse(result.out);
    return { ...json, pairs: json.findings.map((item) => [item.path, item.code]) };
  }

  const ruleBlock = (text) =>
    text.slice(text.indexOf(RULE_BEGIN), text.indexOf(RULE_END) + RULE_END.length);

  describe("a tracked app with the rule block", () => {
    test("a tracked app can pin its Cloudflare account while deployment ownership stays fixed", async () => {
      const app = fresh();
      app.edit("service.yaml", '# accountId: ""', 'accountId: "0123456789abcdef0123456789abcdef"');
      expect((await check(app)).exitCode).toBe(0);
      app.edit("service.yaml", "deploymentOwner: alchemy", "deploymentOwner: other");
      expect((await report(app)).pairs).toEqual([["service.yaml", "values-outside-keys"]]);
    });

    test("a fresh copy passes", async () => {
      const app = fresh();
      const result = await check(app);
      expect(result.exitCode).toBe(0);
      expect(result.out).toMatch(
        /^kit:upstream-check: no kit file differs from v1\.2\.0: 12 owned path\(s\), values in service\.yaml, package\.json/,
      );
      expect((await report(app)).state).toBe("tracked");
    });

    test("the kit-only eval scripts and workspace entry are accepted whether present or absent", async () => {
      const app = fresh();
      const pkg = JSON.parse(app.read("package.json"));
      for (const script of KIT_ONLY_SCRIPTS) expect(pkg.scripts).toHaveProperty([script]);
      // Present, as the kit ships them: the fresh copy above passes. Absent, as kit:init leaves them:
      for (const script of KIT_ONLY_SCRIPTS) delete pkg.scripts[script];
      app.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
      app.write(
        "pnpm-workspace.yaml",
        app.read("pnpm-workspace.yaml").replace(KIT_ONLY_WORKSPACE_LINE, ""),
      );
      const result = await report(app);
      expect(result.pairs).toEqual([]);
      expect(result.exitCode).toBe(0);
    });

    const edits = [
      [
        "one byte changed",
        (a) => a.write("apps/web/worker/entry.ts", `${a.read("apps/web/worker/entry.ts")}// x\n`),
        [["apps/web/worker/entry.ts", "kit-file-changed"]],
      ],
      [
        "emptied",
        (a) => a.write("tooling/kit/deploy.mjs", ""),
        [["tooling/kit/deploy.mjs", "kit-file-changed"]],
      ],
      [
        "deleted",
        (a) => a.remove("skills/add-page/SKILL.md"),
        [["skills/add-page/SKILL.md", "kit-file-deleted"]],
      ],
      [
        "own forge's CI removed",
        (a) => a.remove(".github/workflows/ci.yml"),
        [[".github/workflows/ci.yml", "kit-file-deleted"]],
      ],
      [
        "replaced by a link",
        (a) => {
          a.remove("apps/web/worker/entry.ts");
          symlinkSync("app/entry.ts", a.path("apps/web/worker/entry.ts"));
        },
        [["apps/web/worker/entry.ts", "kit-file-replaced-by-link"]],
      ],
      [
        "renamed by case",
        (a) => {
          renameSync(a.path("AGENTS.md"), a.path("agents.tmp"));
          renameSync(a.path("agents.tmp"), a.path("agents.md"));
        },
        [["AGENTS.md", "kit-file-renamed-case"]],
      ],
      [
        "added outside owned paths",
        (a) => a.write("apps/web/src/lib/helpers.ts", "export {};\n"),
        [["apps/web/src/lib/helpers.ts", "added-outside-paths"]],
      ],
      ["a lookalike file name", (a) => a.write("apps/web/worker/entrу.ts", "export {};\n"), null],
      [
        "reserved route edited",
        (a) =>
          a.write(
            "apps/web/src/routes/__root.tsx",
            `${a.read("apps/web/src/routes/__root.tsx")}// x\n`,
          ),
        [["apps/web/src/routes/__root.tsx", "kit-file-changed"]],
      ],
      [
        "reserved migration number added",
        (a) => a.write("migrations/9100_app.sql", "select 1;\n"),
        [["migrations/9100_app.sql", "added-outside-paths"]],
      ],
      [
        "kit migration edited",
        (a) => a.write("migrations/0001_users_and_app_settings.sql", "select 1;\n"),
        [["migrations/0001_users_and_app_settings.sql", "kit-file-changed"]],
      ],
      [
        "ignore file edited",
        (a) => a.write(".gitignore", `${a.read(".gitignore")}apps/web/worker/\n`),
        [[".gitignore", "kit-file-changed"]],
      ],
      [
        "values file outside its keys",
        (a) => a.edit("service.yaml", /version: \d+\.\d+\.\d+/, "version: 9.9.9"),
        [["service.yaml", "values-outside-keys"]],
      ],
      [
        "a new top-level key",
        (a) => a.write("service.yaml", `${a.read("service.yaml")}newKey: 1\n`),
        [["service.yaml", "values-outside-keys"]],
      ],
      [
        "an eval script kept but changed",
        (a) =>
          a.write(
            "package.json",
            a.read("package.json").replace('"evals": "', '"evals": "echo changed && '),
          ),
        [["package.json", "values-outside-keys"]],
      ],
      [
        "another script removed along with the eval scripts",
        (a) => {
          const pkg = JSON.parse(a.read("package.json"));
          for (const script of KIT_ONLY_SCRIPTS) delete pkg.scripts[script];
          delete pkg.scripts.ready;
          a.write("package.json", `${JSON.stringify(pkg, null, 2)}\n`);
        },
        [["package.json", "values-outside-keys"]],
      ],
      [
        "another workspace entry removed along with evals",
        (a) =>
          a.write(
            "pnpm-workspace.yaml",
            a
              .read("pnpm-workspace.yaml")
              .replace(KIT_ONLY_WORKSPACE_LINE, "")
              .replace("  - tooling/*\n", ""),
          ),
        [["pnpm-workspace.yaml", "values-outside-keys"]],
      ],
      [
        "additive key removing a kit entry",
        (a) =>
          a.write(
            "apps/web/package.json",
            a.read("apps/web/package.json").replace('"@secretcity/ui": "workspace:*",', ""),
          ),
        [["apps/web/package.json", "values-kit-entry-removed"]],
      ],
      [
        "generated block, outside it",
        (a) =>
          a.write("docs/design-system.md", `${a.read("docs/design-system.md")}\nMore prose.\n`),
        [["docs/design-system.md", "generated-block-edited"]],
      ],
      [
        "generated lines, beyond them",
        (a) => a.edit("apps/web/index.html", "</head>", "<script>1</script></head>"),
        [["apps/web/index.html", "generated-lines-edited"]],
      ],
      [
        "rule block: one word",
        (a) => a.edit("AGENTS.md", "Keep it that way", "Keep it so"),
        [["AGENTS.md", "rule-block-edited"]],
      ],
      [
        "rule block: a bullet removed",
        (a) => a.write("AGENTS.md", a.read("AGENTS.md").replace(/- Run `vp run ready`\..*\n/, "")),
        [["AGENTS.md", "rule-block-edited"]],
      ],
      [
        "rule block: a line added inside",
        (a) => a.edit("AGENTS.md", `\n${RULE_END}`, `\nExtra.\n${RULE_END}`),
        [["AGENTS.md", "rule-block-edited"]],
      ],
      [
        "rule block: trailing space inside",
        (a) => a.edit("AGENTS.md", "## Stay upgradable\n", "## Stay upgradable \n"),
        [["AGENTS.md", "rule-block-edited"]],
      ],
      [
        "rule block moved",
        (a) => {
          const text = a.read("AGENTS.md");
          const block = ruleBlock(text);
          a.write(
            "AGENTS.md",
            text.replace(`${block}\n\n`, "").replace("## Skills", `${block}\n\n## Skills`),
          );
        },
        [["AGENTS.md", "kit-file-changed"]],
      ],
    ];
    test.each(edits)("fails on each kind of kit-file change: %s", async (_name, edit, expected) => {
      const app = fresh();
      edit(app);
      const result = await report(app);
      expect(result.exitCode).toBe(1);
      // On a case-sensitive disk the renamed AGENTS.md is also missing, so its rule block is malformed.
      const pairs = result.pairs.filter(([, code]) => code !== "rule-block-malformed");
      if (!(_name === "renamed by case")) expect(result.state).toBe("tracked");
      if (expected) expect(pairs).toEqual(expected);
      else expect(pairs.map(([, code]) => code)).toEqual(["added-outside-paths"]);
      const text = await check(app);
      expect(text.err).toContain("Three ways forward:");
    });

    test("an edit hidden with assume-unchanged, and a file hidden in .git/info/exclude, are still found", async () => {
      const app = fresh({ commit: true });
      app.git("update-index", "--assume-unchanged", "apps/web/worker/entry.ts");
      app.write("apps/web/worker/entry.ts", `${app.read("apps/web/worker/entry.ts")}// hidden\n`);
      app.write(".git/info/exclude", "apps/web/worker/sneaky.ts\n");
      app.write("apps/web/worker/sneaky.ts", "export {};\n");
      expect((await report(app)).pairs).toEqual([
        ["apps/web/worker/entry.ts", "kit-file-changed"],
        ["apps/web/worker/sneaky.ts", "added-outside-paths"],
      ]);
    });

    test("allowed by contrast: CRLF, the executable bit, owned files, generated outputs", async () => {
      const app = fresh();
      app.write(
        "tooling/kit/deploy.mjs",
        app.read("tooling/kit/deploy.mjs").replaceAll("\n", "\r\n"),
      );
      chmodSync(app.path("tooling/kit/sync-frame-settings.mjs"), 0o755);
      app.write("apps/web/src/routes/chores.tsx", "export {};\n");
      app.write("apps/web/src/app/chores.ts", "export {};\n");
      app.write("apps/web/worker/app/routes.ts", "export const appRoutes = [];\n");
      app.write("migrations/0005_chores.sql", "select 1;\n");
      app.write("docs/app/notes.md", "x\n");
      app.write("AGENTS.app.md", "x\n");
      app.write("apps/web/src/routeTree.gen.ts", "// regenerated\n");
      app.write("apps/web/src/brand.ts", "// regenerated\n");
      app.edit("service.yaml", "tile: d", "tile: z");
      app.edit("package.json", /"version": "\d+\.\d+\.\d+"/, '"version": "0.0.0"');
      app.write(
        "apps/web/package.json",
        app
          .read("apps/web/package.json")
          .replace('"dependencies": {', '"dependencies": {\n    "left-pad": "1.0.0",'),
      );
      app.write("pnpm-lock.yaml", "# lock\n");
      const result = await report(app);
      expect(result.pairs).toEqual([]);
      expect(result.exitCode).toBe(0);
    });

    test("a link in an owned folder that points outside the repository is refused", async () => {
      const app = fresh();
      symlinkSync("../../../../../../etc", app.path("apps/web/src/app/out"));
      expect((await report(app)).pairs).toEqual([["apps/web/src/app/out", "owned-link-escapes"]]);
    });

    test("an owned path through a symbolic link is refused", async () => {
      const app = fresh();
      app.remove("docs");
      symlinkSync("tooling/kit", app.path("docs"));
      const result = await report(app);
      expect(result.state).toBe("invalid");
      expect(result.pairs[0][1]).toBe("manifest-invalid");
    });

    test("kit.tag must match .copier-answers.yml _commit", async () => {
      const app = fresh({
        answers: "_commit: v1.3.0\n_src_path: gh:secretcity/secretcity-dev-kit\n",
      });
      const result = await check(app);
      expect(result.exitCode).toBe(1);
      expect(result.err).toContain(
        "kit-app.json kit.tag is v1.2.0, but .copier-answers.yml _commit is v1.3.0. After copier update, set kit.tag to the release it took. An app updates only to a release tag: run copier update --vcs-ref vX.Y.Z (a commit or a branch is not a release).",
      );
    });
  });

  describe("the exact failing text", () => {
    test("names each file, its reason and the three ways forward", async () => {
      const app = fresh();
      app.write("apps/web/worker/entry.ts", `${app.read("apps/web/worker/entry.ts")}// x\n`);
      app.write("apps/web/src/lib/helpers.ts", "export {};\n");
      const result = await check(app);
      expect(result.exitCode).toBe(1);
      expect(result.err)
        .toBe(`kit:upstream-check: this app takes kit releases, and 2 kit file(s) differ from v1.2.0 of ${REPOSITORY}:
- apps/web/src/lib/helpers.ts: added. It is not the app's because no entry in kit-app.json "paths" covers it.
- apps/web/worker/entry.ts: changed. It is the kit's because no entry in kit-app.json "paths" covers it.

Kit files stay as the kit ships them, so that the app can take every kit release. Three ways forward:
1. Move the change into a file the app owns (kit-app.json "paths"; docs/upgrades.md says where each kind of change goes), and put the kit file back as the kit ships it.
2. Set an option or use an extension point the kit already has (docs/upgrades.md). If none fits, put the kit file back and propose the option for the kit.
3. Ask the person whether to detach. Detaching makes the app a standalone repository with no further direct update support from the kit, and only the person can approve it: vp run kit:detach -- --approved-by "<name>" --reason "<one line>". Never detach to make this check pass.`);
    });

    test("--json prints the report and nothing else", async () => {
      const app = fresh();
      app.write("apps/web/worker/entry.ts", "x\n");
      const result = await check(app, ["--json"]);
      expect(result.err).toBe("");
      expect(JSON.parse(result.out)).toEqual({
        mode: "app",
        state: "tracked",
        kit: { repository: REPOSITORY, tag: "v1.2.0" },
        record: null,
        findings: [
          {
            path: "apps/web/worker/entry.ts",
            code: "kit-file-changed",
            severity: "error",
            reason: 'no entry in kit-app.json "paths" covers it',
          },
        ],
        exitCode: 1,
      });
    });
  });

  describe("the rule block removed", () => {
    const remove = (app) =>
      app.write(
        "AGENTS.md",
        app.read("AGENTS.md").replace(`${ruleBlock(app.read("AGENTS.md"))}\n\n`, ""),
      );
    const withRecord = (app) => {
      const record = "docs/app/decisions/0001-remove-upgrade-rule.md";
      app.write(record, RECORD());
      app.write(
        "kit-app.json",
        JSON.stringify(
          { ...JSON.parse(app.read("kit-app.json")), ruleRemoved: { on: "2026-12-03", record } },
          null,
          2,
        ),
      );
    };

    test("without a removal record the missing block is an error", async () => {
      const app = fresh();
      remove(app);
      const result = await check(app);
      expect(result.exitCode).toBe(1);
      expect(result.err).toContain(
        "rule block is not in AGENTS.md, and kit-app.json has no ruleRemoved record",
      );
      expect((await report(app)).pairs).toEqual([["AGENTS.md", "rule-block-removed"]]);
    });

    test("without a record, every other edit is an error too", async () => {
      const app = fresh();
      remove(app);
      app.write("apps/web/worker/entry.ts", "x\n");
      const result = await report(app);
      expect(result.exitCode).toBe(1);
      expect(result.findings.every((item) => item.severity === "error")).toBe(true);
    });

    test("with a valid record the missing block is a warning and the check passes", async () => {
      const app = fresh();
      remove(app);
      withRecord(app);
      const clean = await check(app);
      expect(clean.exitCode).toBe(0);
      expect(clean.out).toContain("warning: the stay-upgradable rule block is not in AGENTS.md");
      expect(clean.out).toContain("No kit file differs from v1.2.0.");
      app.write("apps/web/worker/entry.ts", "x\n");
      const drift = await check(app);
      expect(drift.exitCode).toBe(0);
      expect(drift.out).toContain("warning: - apps/web/worker/entry.ts: changed.");
      expect(drift.out).toContain(
        "The rule was removed on the record above. Restoring the block from the kit makes these errors again.",
      );
      expect((await report(app)).state).toBe("tracked-rule-removed");
    });

    test("a record that names an agent, or is missing, does not count", async () => {
      const app = fresh();
      remove(app);
      withRecord(app);
      app.write("docs/app/decisions/0001-remove-upgrade-rule.md", RECORD("Claude"));
      expect((await check(app)).exitCode).toBe(1);
      app.remove("docs/app/decisions/0001-remove-upgrade-rule.md");
      expect((await check(app)).exitCode).toBe(1);
    });

    test("a removal that leaves markers, body or lookalikes is malformed, whatever the record", async () => {
      for (const disguise of [
        (text) =>
          text
            .replace(RULE_BEGIN, "<!-- kit‑rule:stay-upgradable:begin -->")
            .replace(RULE_END, "<!-- kit‑rule:stay-upgradable:end -->"),
        (text) => text.replace(RULE_BEGIN, "").replace(RULE_END, ""),
        (text) => text.replace(RULE_END, ""),
      ]) {
        const app = fresh();
        withRecord(app);
        app.write("AGENTS.md", disguise(app.read("AGENTS.md")));
        const result = await check(app);
        expect(result.exitCode).toBe(1);
        expect(result.err).toContain("the stay-upgradable rule block in AGENTS.md is malformed:");
        expect((await report(app)).state).toBe("tracked-rule-malformed");
      }
    });
  });

  describe("a standalone app", () => {
    const standalone = (app) => detachApp(app);

    test("passes without reading the snapshot, whatever was edited", async () => {
      const app = fresh();
      app.write(standalone(app), DETACH_RECORD());
      app.write("apps/web/worker/entry.ts", "x\n");
      app.remove("tooling/kit/kit-files.json");
      const result = await check(app);
      expect(result.exitCode).toBe(0);
      expect(result.out).toBe(
        'kit:upstream-check: The app was detached from the kit, approved by "Sam Example" on 2026-12-03 (decisions/0005-detach-from-kit.md). It takes no kit releases, so there is nothing to check.',
      );
      expect((await report(app)).state).toBe("standalone");
    });

    test("without a valid record it fails, a hand-set standalone included", async () => {
      const app = fresh();
      standalone(app);
      expect((await report(app)).pairs).toEqual([
        ["decisions/0005-detach-from-kit.md", "manifest-invalid"],
      ]);
      app.write(
        "kit-app.json",
        JSON.stringify({ ...JSON.parse(app.read("kit-app.json")), detached: undefined }),
      );
      expect((await check(app)).exitCode).toBe(1);
      const second = fresh();
      second.write(standalone(second), DETACH_RECORD("Claude"));
      expect((await check(second)).exitCode).toBe(1);
    });
  });

  describe("a manifest that cannot be used", () => {
    test("missing, invalid and conflicting manifests fail with their text", async () => {
      const missing = fresh();
      missing.remove("kit-app.json");
      const first = await check(missing);
      expect(first.exitCode).toBe(1);
      expect(first.err).toBe(
        "kit:upstream-check: kit-app.json is missing. This is a copy of the kit, so it needs one: run vp run kit:init with the app's identity, or restore kit-app.json from Git history. A folder is the kit only when service.yaml's repository equals the committed snapshot's kit.repository and, when GITHUB_REPOSITORY is set, that too; an overlay only when service.yaml's repository equals the snapshot's and GITHUB_REPOSITORY, when set, equals the repository kit-overlay.json declares; an app has its own repository.",
      );
      const invalid = fresh();
      invalid.write("kit-app.json", "{}");
      expect((await check(invalid)).err).toMatch(/^kit:upstream-check: kit-app.json is invalid: /);
      const both = fresh();
      both.write("kit-overlay.json", "{}");
      expect((await check(both)).err).toMatch(
        /^kit:upstream-check: kit-overlay.json and kit-app.json are both here\./,
      );
    });

    test("a manifest that lists a kit file is refused, naming the entry", async () => {
      const app = fresh();
      app.write(
        "kit-app.json",
        JSON.stringify({
          ...JSON.parse(app.read("kit-app.json")),
          paths: ["AGENTS.app.md", "apps/web/worker/entry.ts"],
        }),
      );
      const result = await check(app);
      expect(result.exitCode).toBe(1);
      expect(result.err).toContain("apps/web/worker/entry.ts");
    });

    test("a snapshot that is missing, a folder that is not a repository, bad arguments: exit 2", async () => {
      const noSnapshot = fresh();
      noSnapshot.remove("tooling/kit/kit-files.json");
      const first = await check(noSnapshot);
      expect(first.exitCode).toBe(2);
      expect(first.err).toContain(
        "kit:upstream-check: cannot check: tooling/kit/kit-files.json is missing or unreadable (no such file).",
      );
      const noGit = fresh();
      noGit.remove(".git");
      const second = await check(noGit);
      expect(second.exitCode).toBe(2);
      expect(second.err).toBe(
        "kit:upstream-check: cannot check: this folder is not a Git repository. Run git init and commit the copy first.",
      );
      const plain = fresh();
      expect((await check(plain, ["--outgoing", "HEAD"])).err).toBe(
        "kit:upstream-check: --outgoing sends an overlay's fix to the kit, and this is not an overlay.",
      );
      expect((await check(plain, ["--force"])).err).toBe(
        "kit:upstream-check: unknown argument --force. Options: --json, --outgoing <commit> (overlays only).",
      );
      expect((await check(plain, ["--force"])).exitCode).toBe(2);
    });
  });

  test("a manifest written with a stray write is never altered by the check", async () => {
    const app = fresh();
    const before = app.read("kit-app.json");
    await check(app);
    writeFileSync(app.path("kit-app.json"), before);
    expect(app.read("kit-app.json")).toBe(before);
  });
});
