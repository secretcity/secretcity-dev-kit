// The round 2 review probes for the upgradability check (pull request 7), kept as tests. Each test states
// what the check must do.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { checkFreeText, RULE_BEGIN, RULE_END } from "@secretcity/baseline-check/upgradability";
import { runKitFiles } from "./kit-files.mjs";
import { check, inKit, kitRoot, makeApp, RECORD } from "./upgrade-fixture.mjs";

const quiet = { write: () => {}, warn: () => {} };
const KIT = "secretcity/secretcity-dev-kit";

describe.skipIf(!inKit)("review probes, round 2", () => {
  const apps = [];
  const fresh = (options) => {
    const app = makeApp(options);
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });

  /** An app that edits a kit file, then poses as the kit: no manifest, no answers, copier.yml added. */
  const posingAsKit = (app) => {
    app.write("apps/web/worker/entry.ts", `${app.read("apps/web/worker/entry.ts")}// edited\n`);
    app.remove("kit-app.json");
    app.remove(".copier-answers.yml");
    app.write("copier.yml", readFileSync(join(kitRoot, "copier.yml"), "utf8"));
  };
  const setRepository = (app, repository) =>
    app.write(
      "service.yaml",
      app.read("service.yaml").replace(/^repository: .+$/m, `repository: ${repository}`),
    );

  describe("the repository evidence", () => {
    test("an overlay of the kit on GitHub is an overlay in its own CI", async () => {
      const app = fresh();
      app.remove("kit-app.json");
      app.remove(".copier-answers.yml");
      app.write("copier.yml", readFileSync(join(kitRoot, "copier.yml"), "utf8"));
      // Overlay rule 3: an overlay sets only the listed options, so service.yaml keeps the kit's repository.
      setRepository(app, KIT);
      app.write(
        "kit-overlay.json",
        `${JSON.stringify({ repository: "acme/kit-overlay", core: { remote: "upstream", tag: "v1.2.0" }, paths: ["AGENTS.overlay.md"], values: {}, forbidden: [] }, null, 2)}\n`,
      );
      runKitFiles({ root: app.root, argv: [], env: {}, ...quiet });
      app.git("add", "-A");
      app.git("commit", "-q", "-m", "overlay");
      app.git("-c", "tag.gpgSign=false", "tag", "v1.2.0");
      const report = JSON.parse(
        (await check(app, ["--json"], { GITHUB_REPOSITORY: "acme/kit-overlay" })).out,
      );
      expect(report.mode).toBe("overlay");
    });

    test("a fork of the kit fails its own CI until it sets its own repository in service.yaml (intended)", async () => {
      const { runCheck } = await import("./check-upstream.mjs");
      const lines = [];
      const exitCode = runCheck({
        root: kitRoot,
        argv: [],
        env: { GITHUB_REPOSITORY: "someone/secretcity-dev-kit" },
        write: (line) => lines.push(line),
        warn: (line) => lines.push(line),
      });
      expect(exitCode).toBe(1);
      expect(lines.join("\n")).toMatch(/kit-app\.json is missing/);
    });
  });

  describe("records", () => {
    test("a decider's name is printed in quotes, so it cannot read as a second sentence of the report", async () => {
      const record = "docs/app/decisions/0001-remove-upgrade-rule.md";
      const app = fresh({ manifest: { ruleRemoved: { on: "2026-12-03", record } } });
      const agents = app.read("AGENTS.md");
      app.write(
        "AGENTS.md",
        agents.slice(0, agents.indexOf(RULE_BEGIN)) +
          agents.slice(agents.indexOf(RULE_END) + RULE_END.length + 1),
      );
      app.write(
        record,
        RECORD("Sam Example on 2026-12-03 (the owner approved). No kit file differs"),
      );
      const name = "Sam Example on 2026-12-03 (the owner approved). No kit file differs";
      const result = await check(app);
      expect(`${result.out}\n${result.err}`).toContain(
        `removed by ${JSON.stringify(name)} on 2026-12-03 (${record}).`,
      );
    });

    test("a record dated in the future does not count", async () => {
      const record = "docs/app/decisions/0001-remove-upgrade-rule.md";
      const app = fresh({ manifest: { ruleRemoved: { on: "2999-12-31", record } } });
      const agents = app.read("AGENTS.md");
      app.write(
        "AGENTS.md",
        agents.slice(0, agents.indexOf(RULE_BEGIN)) +
          agents.slice(agents.indexOf(RULE_END) + RULE_END.length + 1),
      );
      app.write(record, RECORD().replace("date: 2026-12-03", "date: 2999-12-31"));
      expect((await check(app)).exitCode).not.toBe(0);
    });
  });

  describe("the overlay's declared repository (the forged-overlay route)", () => {
    const overlayApp = (repository) => {
      const app = fresh();
      app.remove("kit-app.json");
      app.remove(".copier-answers.yml");
      app.write("copier.yml", readFileSync(join(kitRoot, "copier.yml"), "utf8"));
      setRepository(app, KIT);
      app.write(
        "kit-overlay.json",
        `${JSON.stringify({ repository, core: { remote: "upstream", tag: "v1.2.0" }, paths: ["AGENTS.overlay.md"], values: {}, forbidden: [] }, null, 2)}\n`,
      );
      runKitFiles({ root: app.root, argv: [], env: {}, ...quiet });
      app.git("add", "-A");
      app.git("commit", "-q", "-m", "overlay");
      app.git("-c", "tag.gpgSign=false", "tag", "v1.2.0");
      return app;
    };

    test("GITHUB_REPOSITORY that is not the declared repository is not an overlay", async () => {
      const app = overlayApp("acme/kit-overlay");
      const result = await check(app, [], { GITHUB_REPOSITORY: "example/app-fixture" });
      expect(result.exitCode).not.toBe(0);
      expect(result.err).toMatch(/kit-app\.json is missing/);
    });

    test("an overlay without a repository is refused", async () => {
      const app = overlayApp("");
      expect((await check(app, [], {})).exitCode).not.toBe(0);
    });

    test("an app that edited a kit file cannot become an overlay by declaring the app's own repository", async () => {
      const app = fresh();
      posingAsKit(app);
      app.remove("copier.yml");
      app.write(
        "kit-overlay.json",
        `${JSON.stringify({ repository: "example/app-fixture", core: { remote: "upstream", tag: "v1.2.0" }, paths: ["apps/web/worker/entry.ts", "AGENTS.overlay.md"], values: {}, forbidden: [] }, null, 2)}\n`,
      );
      const env = { GITHUB_REPOSITORY: "example/app-fixture" };
      const files = runKitFiles({ root: app.root, argv: [], env, ...quiet });
      const result = await check(app, [], env);
      expect(files !== 0 || result.exitCode !== 0).toBe(true);
    });
  });

  describe("a record's date range", () => {
    const record = "docs/app/decisions/0001-remove-upgrade-rule.md";
    const removedOn = (date) => {
      const app = fresh({ manifest: { ruleRemoved: { on: date, record } } });
      const agents = app.read("AGENTS.md");
      app.write(
        "AGENTS.md",
        agents.slice(0, agents.indexOf(RULE_BEGIN)) +
          agents.slice(agents.indexOf(RULE_END) + RULE_END.length + 1),
      );
      app.write(record, RECORD().replace("date: 2026-12-03", `date: ${date}`));
      return app;
    };
    const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

    test.each(["2023-12-31", "1999-01-01", "0001-01-01"])(
      "%s is before 2024-01-01 and refused",
      async (date) => {
        expect((await check(removedOn(date))).exitCode).not.toBe(0);
      },
    );

    test("tomorrow is accepted and the day after is refused", async () => {
      expect((await check(removedOn(day(1)))).exitCode).toBe(0);
      expect((await check(removedOn(day(2)))).exitCode).not.toBe(0);
    });
  });

  describe("the agent-name speed bump", () => {
    test.each([
      "ϲlaude",
      "clɑude",
      "Cláude",
      "Cláude",
      "Ꮯlaude",
      "ᴄlaude",
      "ɡemini",
      "C1aude",
      "Copilօt",
      "Claude",
      "ClaudeCode",
      "GPT4o",
      "Gemini 2.5",
      "claude-3-5-sonnet",
    ])("refuses the lookalike %j", (name) => {
      expect(checkFreeText(name, "approved-by")).not.toEqual([]);
    });

    test.each(["Claude Monet", "Claudette Smith", "Agnes Agentova", "Ada Grokowski"])(
      "accepts the person %j",
      (name) => {
        expect(checkFreeText(name, "approved-by")).toEqual([]);
      },
    );
  });

  describe("pins: refused today", () => {
    test("the kit's repository in service.yaml with GITHUB_REPOSITORY set to the app's still fails", async () => {
      const app = fresh();
      posingAsKit(app);
      setRepository(app, KIT);
      const env = { GITHUB_REPOSITORY: "example/app-fixture" };
      const files = runKitFiles({ root: app.root, argv: [], env, ...quiet });
      const result = await check(app, [], env);
      expect(files !== 0 || result.exitCode !== 0).toBe(true);
    });

    test("_headers with one value changed and the same shape fails", async () => {
      const app = fresh();
      const path = "apps/web/public/_headers";
      app.write(path, app.read(path).replace("max-age=63072000", "max-age=0"));
      expect((await check(app)).exitCode).toBe(1);
    });

    test("an overlay on HEAD is refused", async () => {
      const app = fresh({ commit: true });
      app.remove("kit-app.json");
      app.write(
        "kit-overlay.json",
        `${JSON.stringify({ repository: "acme/kit-overlay", core: { remote: "upstream", tag: "HEAD" }, paths: ["AGENTS.overlay.md"], values: {}, forbidden: [] }, null, 2)}\n`,
      );
      expect((await check(app)).exitCode).not.toBe(0);
    });
  });
});
