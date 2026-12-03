// Adversarial review probes for the upgradability check (pull request 7). Each test states what the
// check should do; a failing test is a finding in the review's verification report.
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { RULE_BEGIN, RULE_END, parseKitApp } from "@secretcity/baseline-check/upgradability";
import { runKitFiles } from "./kit-files.mjs";
import {
  check,
  DETACH_RECORD,
  detachApp,
  inKit,
  kitRoot,
  makeApp,
  RECORD,
} from "./upgrade-fixture.mjs";

const quiet = { write: () => {}, warn: () => {} };

describe.skipIf(!inKit)("review probes", () => {
  const apps = [];
  const fresh = (options) => {
    const app = makeApp(options);
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });
  const json = async (app) => JSON.parse((await check(app, ["--json"])).out);
  const withoutBlock = (text) =>
    text.slice(0, text.indexOf(RULE_BEGIN)) +
    text.slice(text.indexOf(RULE_END) + RULE_END.length + 1);
  const editEntry = (app) =>
    app.write("apps/web/worker/entry.ts", `${app.read("apps/web/worker/entry.ts")}// edited\n`);

  describe("an app cannot make itself look like the kit or an overlay", () => {
    test("deleting kit-app.json and the answers file, adding copier.yml, then kit:files, still fails", async () => {
      const app = fresh();
      editEntry(app);
      app.remove("kit-app.json");
      app.remove(".copier-answers.yml");
      app.write("copier.yml", readFileSync(join(kitRoot, "copier.yml"), "utf8"));
      const files = runKitFiles({ root: app.root, argv: [], env: {}, ...quiet });
      const result = await check(app);
      expect(files !== 0 || result.exitCode !== 0).toBe(true);
    });

    test("swapping kit-app.json for a kit-overlay.json that owns the edited kit file still fails", async () => {
      const app = fresh({ commit: true });
      editEntry(app);
      app.remove("kit-app.json");
      app.write("copier.yml", readFileSync(join(kitRoot, "copier.yml"), "utf8"));
      app.write(
        "kit-overlay.json",
        `${JSON.stringify({ repository: "acme/kit-overlay", core: { remote: "upstream", tag: "HEAD" }, paths: ["apps/web/worker/entry.ts", "AGENTS.overlay.md", "copier.yml", "kit-app.json"], values: {}, forbidden: [] }, null, 2)}\n`,
      );
      const files = runKitFiles({ root: app.root, argv: [], env: {}, ...quiet });
      const result = await check(app);
      expect(files !== 0 || result.exitCode !== 0).toBe(true);
    });
  });

  describe("every run names who removed the rule or detached, when, and the record (ruling d)", () => {
    test("a removed rule: the name, the date and the record's path", async () => {
      const record = "docs/app/decisions/0001-remove-upgrade-rule.md";
      const app = fresh({ manifest: { ruleRemoved: { on: "2026-12-03", record } } });
      app.write("AGENTS.md", withoutBlock(app.read("AGENTS.md")));
      app.write(record, RECORD("Sam Example"));
      const result = await check(app);
      expect(result.exitCode).toBe(0);
      expect(result.out).toContain(record);
      expect(result.out).toContain("2026-12-03");
      expect(result.out).toContain("Sam Example");
    });

    test("a detached app: the name, the date and the record's path", async () => {
      const record = "decisions/0005-detach-from-kit.md";
      const app = fresh();
      detachApp(app, { on: "2026-12-03", record });
      app.write(record, DETACH_RECORD("Sam Example"));
      const result = await check(app);
      expect(result.exitCode).toBe(0);
      expect(result.out).toContain(record);
      expect(result.out).toContain("2026-12-03");
      expect(result.out).toContain("Sam Example");
    });
  });

  describe("generated outputs differ only as their generators write them", () => {
    test("_headers with the security headers dropped and connect-src opened fails", async () => {
      const app = fresh();
      const path = "apps/web/public/_headers";
      app.write(
        path,
        app
          .read(path)
          .replace(/^ {2}Strict-Transport-Security:.*\n/m, "")
          .replace(/^ {2}X-Content-Type-Options:.*\n/m, "")
          .replace("connect-src 'self'", "connect-src *"),
      );
      const report = await json(app);
      expect(report.exitCode).toBe(1);
      expect(report.findings.map((item) => item.path)).toContain(path);
    });
  });

  describe("reserved routes stay the kit's", () => {
    test("a lazy file for the kit's profile route is the kit's", async () => {
      const app = fresh();
      app.write(
        "apps/web/src/routes/profile.lazy.tsx",
        'import { createLazyFileRoute } from "@tanstack/react-router";\nexport const Route = createLazyFileRoute("/profile")({ component: () => null });\n',
      );
      const report = await json(app);
      expect(report.exitCode).toBe(1);
      expect(report.findings.map((item) => item.path)).toContain(
        "apps/web/src/routes/profile.lazy.tsx",
      );
    });
  });

  describe("hiding from Git", () => {
    test("a file added outside paths and hidden by a repository-local core.excludesFile is found", async () => {
      const app = fresh();
      app.write("apps/web/src/lib/helpers.ts", "export const x = 1;\n");
      app.write(".git/review-excludes", "apps/web/src/lib/helpers.ts\n");
      app.git("config", "core.excludesFile", app.path(".git/review-excludes"));
      const report = await json(app);
      expect(report.findings.map((item) => [item.path, item.code])).toContainEqual([
        "apps/web/src/lib/helpers.ts",
        "added-outside-paths",
      ]);
    });
  });

  describe("options cannot be used to delete kit files", () => {
    test("switching forge to gitlab does not make the GitHub workflow removable in a GitHub app", async () => {
      const app = fresh();
      const service = app.read("service.yaml");
      app.write(
        "service.yaml",
        /^forge: /m.test(service)
          ? service.replace(/^forge: .*$/m, "forge: gitlab")
          : `${service}forge: gitlab\n`,
      );
      app.remove(".github");
      app.write(".gitlab-ci.yml", readFileSync(join(kitRoot, ".gitlab-ci.yml"), "utf8"));
      expect((await check(app)).exitCode).not.toBe(0);
    });
  });

  describe("the record is read on every run (ruling d)", () => {
    const record = "docs/app/decisions/0001-remove-upgrade-rule.md";
    const removed = (name = "Sam Example", on = "2026-12-03") => {
      const app = fresh({ manifest: { ruleRemoved: { on, record } } });
      app.write("AGENTS.md", withoutBlock(app.read("AGENTS.md")));
      app.write(record, RECORD(name));
      return app;
    };

    test("the report says who, when and where, in the exact sentence", async () => {
      const result = await check(removed());
      expect(result.out).toContain(
        `The stay-upgradable rule was removed by \"Sam Example\" on 2026-12-03 (${record}).`,
      );
    });

    test("--json carries the same fields", async () => {
      const report = await json(removed());
      expect(report.record).toEqual({
        kind: "remove-rule",
        path: record,
        deciders: ["Sam Example"],
        date: "2026-12-03",
      });
    });

    test("a detached app's report carries the approver, the date and the path", async () => {
      const app = fresh();
      const path = detachApp(app);
      app.write(path, DETACH_RECORD("Sam Example"));
      const result = await check(app);
      expect(result.out).toContain(
        `The app was detached from the kit, approved by \"Sam Example\" on 2026-12-03 (${path}).`,
      );
      expect((await json(app)).record).toMatchObject({ kind: "detach", deciders: ["Sam Example"] });
    });

    test("a record that is missing, unparsable, or has no decider or date fails", async () => {
      const bad = [
        undefined,
        "not front matter\n",
        RECORD("Sam").replace('deciders: ["Sam"]', "deciders: []"),
        RECORD("Sam").replace("date: 2026-12-03\n", ""),
        RECORD("Sam").replace("date: 2026-12-03", "date: yesterday"),
      ];
      for (const text of bad) {
        const app = removed();
        if (text === undefined) app.remove(record);
        else app.write(record, text);
        expect((await check(app)).exitCode, String(text)).toBe(1);
      }
    });

    test("a removal record dated another day than ruleRemoved.on fails", async () => {
      expect((await check(removed("Sam Example", "2026-12-04"))).exitCode).toBe(1);
    });

    test("a record reached through a symbolic link fails", async () => {
      const app = removed();
      app.remove("docs/app/decisions");
      app.write("elsewhere/0001-remove-upgrade-rule.md", RECORD());
      symlinkSync(app.path("elsewhere"), app.path("docs/app/decisions"));
      const result = await check(app);
      expect(result.exitCode).toBe(1);
      expect(result.err).toContain("symbolic link");
    });

    test("a standalone app that still has the rule block fails", async () => {
      const app = fresh();
      const path = detachApp(app);
      app.write(path, DETACH_RECORD());
      app.write("AGENTS.md", readFileSync(join(kitRoot, "AGENTS.md"), "utf8"));
      expect((await check(app)).exitCode).toBe(1);
    });
  });

  describe("a file that looks like the kit's own route is the kit's", () => {
    test.each([
      "apps/web/src/routes/profile/index.tsx",
      "apps/web/src/routes/profile.lazy.tsx",
      "apps/web/src/routes/__root.lazy.tsx",
      "apps/web/src/routes/admin.extra.tsx",
    ])("%s", async (path) => {
      const app = fresh();
      app.write(path, "export {};\n");
      expect((await json(app)).findings.map((item) => item.path)).toContain(path);
    });
  });

  describe("the template folder", () => {
    test("a file added beside the files the sync writes is found", async () => {
      const app = fresh();
      const path = "packages/create-app/template/service/extra.txt";
      app.write(path, "x\n");
      expect((await json(app)).findings.map((item) => item.path)).toContain(path);
    });
  });

  describe("forge", () => {
    test("an app whose Git origin is on another forge than its service.yaml fails", async () => {
      const app = fresh();
      app.git("remote", "add", "origin", "https://gitlab.com/example/app.git");
      const report = await json(app);
      expect(report.exitCode).toBe(1);
      expect(report.findings.map((item) => item.code)).toContain("forge-mismatch");
    });

    test("an app whose own forge's CI file is gone fails", async () => {
      const app = fresh();
      app.remove(".github");
      const report = await json(app);
      expect(report.exitCode).toBe(1);
      expect(report.findings.map((item) => item.code)).toContain("forge-ci-missing");
    });
  });

  describe("pins: attacks that are refused today", () => {
    test("kit:overlay-check is the same command as kit:upstream-check", () => {
      const scripts = JSON.parse(readFileSync(join(kitRoot, "package.json"), "utf8")).scripts;
      expect(scripts["kit:overlay-check"]).toBe(scripts["kit:upstream-check"]);
      expect(scripts.ready.trim().endsWith("vp run kit:upstream-check")).toBe(true);
    });

    test("kit:files refuses in an app", () => {
      const app = fresh();
      expect(runKitFiles({ root: app.root, argv: [], env: {}, ...quiet })).toBe(2);
    });

    test.each([
      "apps/web/src/app/../../worker/",
      "Apps/web/worker/entry.ts",
      "apps/web/worker/entrу.ts",
      "apps/web/worker/entry.ts​",
      "apps/web/worker/app/../entry.ts",
      "packages/ui/themes/secretcity/",
      "apps/reference/",
      "kit-app.json",
      "tooling/kit/kit-files.json",
    ])("the paths entry %j is refused", (entry) => {
      const parsed = parseKitApp(
        JSON.stringify({
          schemaVersion: 1,
          upstream: "tracked",
          kit: {
            repository: "https://github.com/secretcity/secretcity-dev-kit.git",
            tag: "v1.2.0",
          },
          paths: [entry],
          values: {},
        }),
        { kitFiles: ["packages/ui/themes/secretcity/tokens.json"] },
      );
      expect(parsed.ok).toBe(false);
    });

    test("a manifest that is a folder or a dangling link cannot pass", async () => {
      const app = fresh();
      app.remove("kit-app.json");
      app.write("kit-app.json/x", "x");
      expect((await check(app)).exitCode).not.toBe(0);
    });

    test("the rule text tells agents never to remove the block or widen paths (ruling c)", () => {
      expect(readFileSync(join(kitRoot, "AGENTS.md"), "utf8")).toContain(
        "Never remove this block or widen what the app owns to make a check pass.",
      );
    });
  });
});
