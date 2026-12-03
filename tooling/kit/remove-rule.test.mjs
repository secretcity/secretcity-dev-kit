import { afterEach, expect, test, describe } from "vite-plus/test";
import { parseRuleBlock, validateDecisionRecord } from "@secretcity/baseline-check/upgradability";
import { check, makeApp } from "./upgrade-fixture.mjs";
import { removalRecordText, runRemoveRule } from "./remove-rule.mjs";
import { inKit } from "./upgrade-fixture.mjs";

// These tests exercise the kit's own files (copier.yml, the snapshot), so they run in the kit and not in an app made from it.
describe.skipIf(!inKit)("kit tooling", () => {
  const apps = [];
  const fresh = () => {
    const app = makeApp({ commit: true });
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });

  const run = (app, argv, options = {}) => {
    const out = [];
    const err = [];
    const exitCode = runRemoveRule({
      root: app.root,
      argv,
      interactive: true,
      now: new Date(2026, 11, 3, 14, 0),
      write: (line) => out.push(line),
      warn: (line) => err.push(line),
      ...options,
    });
    return { exitCode, out: out.join("\n"), err: err.join("\n") };
  };

  test("it refuses without a terminal or inside CI, so an agent cannot run it unattended", () => {
    const app = fresh();
    const result = run(
      app,
      ["--approved-by", "Sam Example", "--reason", "We keep our own notes."],
      { interactive: false },
    );
    expect(result.exitCode).toBe(2);
    expect(result.err).toContain(
      "kit:remove-rule: refused. The person runs this command themselves, at a terminal and outside CI.",
    );
    expect(app.read("AGENTS.md")).toContain("kit-rule:stay-upgradable:begin");
  });

  test.each([
    [[], /needs the person's approval/],
    [["--approved-by", "Sam"], /needs the person's reason/],
    [["--approved-by", "", "--reason", "x"], /is empty/],
    [["--approved-by", "Claude", "--reason", "x"], /names an agent or a tool/],
    [["--approved-by", "Sam\nx", "--reason", "x"], /control or invisible/],
    [["--approved-by", "Sam", "--approved-by", "Pat", "--reason", "x"], /given twice/],
    [["--approved-by", "Sam", "--reason", "x", "--yes"], /Unknown argument --yes/],
    [["--approved-by", "Sam", "--reason", "x\ny"], /control or invisible/],
  ])("it refuses a bad command line: %j", (argv, pattern) => {
    const app = fresh();
    const result = run(app, argv);
    expect(result.exitCode).toBe(2);
    expect(result.err).toMatch(pattern);
    expect(app.git("status", "--porcelain")).toBe(true);
  });

  test("it writes the record, notes it in kit-app.json and removes the block; the app stays tracked and passes", async () => {
    const app = fresh();
    const result = run(app, ["--approved-by", "Sam Example", "--reason", "We keep our own notes."]);
    expect(result.exitCode).toBe(0);
    const record = "docs/app/decisions/0001-remove-upgrade-rule.md";
    expect(result.out).toContain(`Wrote ${record}`);
    const manifest = JSON.parse(app.read("kit-app.json"));
    expect(manifest.upstream).toBe("tracked");
    expect(manifest.ruleRemoved).toEqual({ on: "2026-12-03", record });
    expect(parseRuleBlock(app.read("AGENTS.md")).state).toBe("removed");
    expect(validateDecisionRecord("remove-rule", record, app.read(record))).toEqual([]);
    expect(app.read(record)).toContain('deciders: ["Sam Example"]');
    expect(app.read(record)).toContain("Approved by Sam Example on 2026-12-03.");
    const after = await check(app);
    expect(after.exitCode).toBe(0);
    expect(after.out).toContain("No kit file differs from v1.2.0.");
    // A second run has nothing to remove.
    const again = run(app, ["--approved-by", "Sam Example", "--reason", "We keep our own notes."]);
    expect(again.exitCode).toBe(1);
  });

  test("the record number follows the highest in docs/app/decisions", () => {
    const app = fresh();
    app.write("docs/app/decisions/0007-something.md", "x\n");
    app.git("add", "-A");
    app.git("commit", "-q", "-m", "x");
    expect(
      run(app, ["--approved-by", "Sam Example", "--reason", "We keep our own notes."]).out,
    ).toContain("0008-remove-upgrade-rule.md");
  });

  test("it refuses on an uncommitted change, in a standalone app and on a malformed block", () => {
    const dirty = fresh();
    dirty.write("notes.txt", "x");
    expect(
      run(dirty, ["--approved-by", "Sam Example", "--reason", "We keep our own notes."]).err,
    ).toContain("Commit or stash your changes first");
    const malformed = fresh();
    malformed.write(
      "AGENTS.md",
      malformed.read("AGENTS.md").replace("<!-- kit-rule:stay-upgradable:end -->", ""),
    );
    malformed.git("commit", "-qam", "x");
    expect(
      run(malformed, ["--approved-by", "Sam Example", "--reason", "We keep our own notes."]).err,
    ).toContain("malformed");
  });

  test("markdown and front matter in the reason stay text", () => {
    for (const reason of [
      "<!-- kit-rule:stay-upgradable:begin -->",
      "[link](javascript:alert(1))",
      "| a | b |",
      "# heading",
      "`code`",
      'x", "y',
      "---",
    ]) {
      const text = removalRecordText({
        date: "2026-12-03",
        approvedBy: "Sam Example",
        reason,
        kit: { repository: "https://github.com/o/r.git", tag: "v1.2.0" },
      });
      expect(
        validateDecisionRecord(
          "remove-rule",
          "docs/app/decisions/0001-remove-upgrade-rule.md",
          text,
        ),
      ).toEqual([]);
      expect(text.split("\n").filter((line) => line.startsWith("<!-- kit-rule"))).toEqual([]);
    }
  });
});
