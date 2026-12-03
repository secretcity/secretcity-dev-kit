// Review probes for the kit:detach pull request (10). A failing test is a finding; the report names
// each one. Every probe works on a throwaway app in a temporary folder: no account, no network.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { parse as parseYaml } from "yaml";
import { RULE_BEGIN, RULE_END } from "@secretcity/baseline-check/upgradability";
import { runDetach } from "./detach.mjs";
import { buildSnapshot, renderSnapshot, SNAPSHOT_PATH } from "./kit-files.mjs";
import { check, inKit, kitRoot, makeApp } from "./upgrade-fixture.mjs";

const APPROVAL = ["--approved-by", "Sam Example", "--reason", "We need our own worker layout."];

const recordsIn = (app) =>
  readdirSync(app.path("decisions")).filter((name) => name.endsWith("-detach-from-kit.md"));

const bl801 = (app) => {
  try {
    const out = execFileSync(
      process.execPath,
      [join(kitRoot, "packages/baseline-check/bin/baseline-check.mjs"), app.root, "--json"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return JSON.parse(out).findings.filter((item) => item.ruleId === "BL-801");
  } catch (error) {
    return JSON.parse(error.stdout).findings.filter((item) => item.ruleId === "BL-801");
  }
};
const bl801Errors = (app) => bl801(app).filter((item) => item.severity === "error");
const claimTwoPointZero = (app) => app.edit("service.yaml", "version: 1.2.0", "version: 2.0.0");
const withoutRuleBlock = (text) => {
  const lines = text.split("\n");
  return [
    ...lines.slice(0, lines.indexOf(RULE_BEGIN)),
    ...lines.slice(lines.indexOf(RULE_END) + 1),
  ].join("\n");
};

describe.skipIf(!inKit)("review 10 probes", () => {
  const apps = [];
  const cleanups = [];
  const fresh = (options = {}) => {
    const app = makeApp({ commit: true, ...options });
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
    for (const undo of cleanups.splice(0)) undo();
  });
  const run = (app, argv = APPROVAL) => {
    const out = [];
    const err = [];
    const exitCode = runDetach({
      root: app.root,
      argv,
      now: new Date(2026, 11, 3, 14, 0),
      write: (line) => out.push(line),
      warn: (line) => err.push(line),
    });
    return { exitCode, out: out.join("\n"), err: err.join("\n") };
  };

  // 1. Reaching the effect of detaching without any record.
  test("an app that poses as the kit (no kit-app.json, no answers, a copier.yml) fails the check or BL-801", async () => {
    const app = fresh();
    app.remove("kit-app.json");
    app.remove(".copier-answers.yml");
    app.write("copier.yml", "_answers_file: .copier-answers.yml\n");
    app.write("AGENTS.md", withoutRuleBlock(app.read("AGENTS.md")));
    app.write("apps/web/worker/entry.ts", "export {};\n");
    claimTwoPointZero(app);
    // What `vp run kit:files` does in a folder it takes for the kit.
    app.write(SNAPSHOT_PATH, renderSnapshot(buildSnapshot(app.root)));
    const result = await check(app);
    const failedSomewhere = result.exitCode !== 0 || bl801Errors(app).length > 0;
    expect(failedSomewhere, `check said: ${result.out}${result.err}`).toBe(true);
  });

  test("the check prints who approved the detach on every run, as decision 0004 section 8 says", async () => {
    const app = fresh();
    expect(run(app).exitCode).toBe(0);
    const result = await check(app);
    expect(result.exitCode).toBe(0);
    expect(result.out).toContain("Sam Example");
  });

  test.each([
    ["Cyrillic capital Es", "Сlaude"],
    ["fullwidth letters", "Ｃｌａｕｄｅ"],
    ["one word", "ClaudeCode"],
    ["with a version", "GPT4o"],
  ])("the agent-name refusal holds for a lookalike: %s", (_label, name) => {
    const app = fresh();
    const result = run(app, ["--approved-by", name, "--reason", "x reason"]);
    expect(result.exitCode).toBe(2);
    expect(recordsIn(app)).toEqual([]);
  });

  test("a hand-set standalone with no record is a BL-801 error at the baseline the kit claims today", () => {
    const app = fresh();
    app.write(
      "kit-app.json",
      JSON.stringify({
        ...JSON.parse(app.read("kit-app.json")),
        upstream: "standalone",
        detached: { on: "2026-12-03", record: "decisions/0099-detach-from-kit.md" },
      }),
    );
    // service.yaml is left as the kit ships it at this head (baseline.version 1.2.0).
    expect(bl801Errors(app).length).toBeGreaterThan(0);
  });

  test("a detach record whose date is not kit-app.json detached.on fails the check", async () => {
    const app = fresh();
    expect(run(app).exitCode).toBe(0);
    const record = JSON.parse(app.read("kit-app.json")).detached.record;
    app.edit(record, "date: 2026-12-03", "date: 2020-01-01");
    expect((await check(app)).exitCode).toBe(1);
  });

  test("a detach record reached through a decisions folder that links outside the repository fails the check", async () => {
    const app = fresh();
    expect(run(app).exitCode).toBe(0);
    const outside = mkdtempSync(join(tmpdir(), "outside-"));
    cleanups.push(() => rmSync(outside, { recursive: true, force: true }));
    renameSync(app.path("decisions"), join(outside, "decisions"));
    symlinkSync(join(outside, "decisions"), app.path("decisions"));
    expect((await check(app)).exitCode).toBe(1);
  });

  // 2. Detach leaves the app consistent, and a failed run writes nothing.
  test("an answers file that already says _detached: false says true after the detach", () => {
    const app = fresh({
      answers:
        "_commit: v1.2.0\n_src_path: gh:secretcity/secretcity-dev-kit\nforge: github\n_detached: false\n",
    });
    expect(run(app).exitCode).toBe(0);
    expect(parseYaml(app.read(".copier-answers.yml"))._detached).toBe(true);
  });

  test("a write that fails half-way refuses and leaves every file as it was", () => {
    const app = fresh();
    const before = ["kit-app.json", "AGENTS.md", ".copier-answers.yml"].map((file) =>
      app.read(file),
    );
    // An empty folder is invisible to Git, so the tree is clean; it stands in for any failed write
    // (a full disk, a read-only file) after the record and the first files are written.
    mkdirSync(app.path(`AGENTS.md.tmp-${process.pid}`));
    let result;
    let thrown;
    try {
      result = run(app);
    } catch (error) {
      thrown = error;
    }
    // Each expectation is soft, so the report shows every half-written file, not only the first.
    expect.soft(thrown, "it throws instead of refusing").toBeUndefined();
    expect.soft(result?.err ?? "", "it says it refused").toMatch(/^kit:detach: refused\./);
    for (const [at, file] of ["kit-app.json", "AGENTS.md", ".copier-answers.yml"].entries()) {
      expect.soft(app.read(file), `${file} is as it was`).toBe(before[at]);
    }
    expect.soft(recordsIn(app), "no record is left behind").toEqual([]);
  });

  test("the check and BL-801 agree on a standalone app that still carries the rule block", async () => {
    const app = fresh();
    const agents = app.read("AGENTS.md");
    expect(run(app).exitCode).toBe(0);
    app.write("AGENTS.md", agents);
    claimTwoPointZero(app);
    const checkFailed = (await check(app)).exitCode !== 0;
    const baselineFailed = bl801Errors(app).length > 0;
    expect({ checkFailed, baselineFailed }).toEqual({
      checkFailed: baselineFailed,
      baselineFailed,
    });
  });

  // The tests' own oracle for "writes nothing".
  test("the 'writes nothing' oracle in detach.test.mjs sees an untracked record", () => {
    const app = fresh();
    app.write("decisions/0099-detach-from-kit.md", "x\n");
    // detach.test.mjs: `const clean = (app) => app.git("status", "--porcelain")`, expected to be true,
    // plus `app.git("diff", "--quiet")`.
    const cleanSaysClean = app.git("status", "--porcelain") === true;
    let diffSaysClean = true;
    try {
      app.git("diff", "--quiet");
    } catch {
      diffSaysClean = false;
    }
    expect(cleanSaysClean && diffSaysClean).toBe(false);
  });
});
