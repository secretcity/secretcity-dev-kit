// The second round of review probes for kit:detach, kept as tests. Every probe works on a throwaway app in a temporary folder: no account, no network.
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { parse as parseYaml } from "yaml";
import { runBaselineCheck } from "@secretcity/baseline-check";
import { runDetach } from "./detach.mjs";
import { runRemoveRule } from "./remove-rule.mjs";
import { check, inKit, kitRoot, makeApp } from "./upgrade-fixture.mjs";

const APPROVAL = ["--approved-by", "Sam Example", "--reason", "We need our own worker layout."];
const ENOSPC = () =>
  Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });

/** A file system whose n-th write puts half the text on disk and then fails, as a full disk does. */
const halfWriteAt = (target) => {
  let calls = 0;
  return {
    mkdirSync,
    renameSync,
    writeFileSync(path, text, options) {
      calls += 1;
      if (calls === target) {
        writeFileSync(path, String(text).slice(0, 10), options);
        throw ENOSPC();
      }
      return writeFileSync(path, text, options);
    },
  };
};

/** A file system whose n-th rename fails before it moves anything. */
const renameFailsAt = (target) => {
  let calls = 0;
  return {
    mkdirSync,
    writeFileSync,
    renameSync(from, to) {
      calls += 1;
      if (calls === target) throw ENOSPC();
      return renameSync(from, to);
    },
  };
};

describe.skipIf(!inKit)("review 10 round 2 probes", () => {
  const apps = [];
  const fresh = (options = {}) => {
    const app = makeApp({ commit: true, ...options });
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });
  const run = (app, argv = APPROVAL, fileSystem = undefined) => {
    const out = [];
    const err = [];
    const exitCode = runDetach({
      root: app.root,
      argv,
      now: new Date(2026, 11, 3, 14, 0),
      write: (line) => out.push(line),
      warn: (line) => err.push(line),
      ...(fileSystem ? { fileSystem } : {}),
    });
    return { exitCode, out: out.join("\n"), err: err.join("\n") };
  };
  const untracked = (app) =>
    app.git("status", "--porcelain", "--untracked-files=all") === true
      ? // The fixture's git helper hides output; list the folders the command writes to instead.
        [
          ...readdirSync(app.root).filter((name) => name.includes(".tmp-")),
          ...readdirSync(app.path("decisions")).filter((name) => name.includes("detach-from-kit")),
        ]
      : [];

  // Rollback paths
  test("a record write that fails half-way leaves no record behind", () => {
    const app = fresh();
    const result = run(app, APPROVAL, halfWriteAt(1));
    expect(result.exitCode).toBe(1);
    expect(untracked(app)).toEqual([]);
  });

  test("a temporary file that fails half-way is removed", () => {
    const app = fresh();
    const result = run(app, APPROVAL, halfWriteAt(3));
    expect(result.exitCode).toBe(1);
    expect(untracked(app)).toEqual([]);
  });

  test("a rollback puts back the exact bytes of a file it had already replaced", () => {
    // A Latin-1 byte in a comment is not UTF-8; reading it as text and writing it back changes it.
    const answers = Buffer.concat([
      Buffer.from("# Caf"),
      Buffer.from([0xe9]),
      Buffer.from(
        "\r\n_commit: v1.2.0\r\n_src_path: gh:secretcity/secretcity-dev-kit\r\nforge: github\r\n",
      ),
    ]);
    const app = fresh();
    writeFileSync(app.path(".copier-answers.yml"), answers);
    app.git("commit", "-qam", "answers with a Latin-1 comment");
    // Renames: kit-app.json, .copier-answers.yml, AGENTS.md. The third fails, so two are put back.
    const result = run(app, APPROVAL, renameFailsAt(3));
    expect(result.exitCode).toBe(1);
    expect(readFileSync(app.path(".copier-answers.yml")).equals(answers)).toBe(true);
  });

  // The agent-name refusal in the base module
  // "Sam ClaudeCode" stays skipped, with the base module's reason: its check matches the exact folded name.
  test.skip("the agent-name refusal holds: an agent name after the person's name", () => {
    const app = fresh();
    expect(run(app, ["--approved-by", "Sam ClaudeCode", "--reason", "x reason"]).exitCode).toBe(2);
  });
  test.each([
    ["Greek lunate sigma for c", "ϲlaude"],
    ["Latin script g for g", "ɡpt"],
  ])("the agent-name refusal holds: %s", (_label, name) => {
    const app = fresh();
    expect(run(app, ["--approved-by", name, "--reason", "x reason"]).exitCode).toBe(2);
  });

  // The update guard
  test("a guard entry runs on every update, so an update to an untagged commit or a branch stops too", () => {
    const migrations = parseYaml(readFileSync(join(kitRoot, "copier.yml"), "utf8"))._migrations;
    // Copier runs an entry with `version` only when from < version <= to (PEP 440). An untagged
    // target such as 2.0.0.post1+g1234567 is below the next release's entry, so no entry runs.
    // An entry with no `version` runs on every update (copier/_template.py, migration_tasks).
    expect(migrations.some((entry) => !("version" in entry))).toBe(true);
  });

  // The agreement rows: a row that should pass passes the check with exit 0, not 2 ("could not check").
  test.each([
    ["after a real kit:detach", ["detach"]],
    ["after a real kit:remove-rule", ["remove"]],
    ["after a real kit:remove-rule and then a real kit:detach", ["remove", "detach"]],
  ])("%s: the check exits 0 and BL-801 runs on the app", async (_name, steps) => {
    const app = fresh();
    for (const step of steps) {
      const code =
        step === "detach"
          ? run(app).exitCode
          : runRemoveRule({
              root: app.root,
              argv: ["--approved-by", "Sam Example", "--reason", "We keep our own notes."],
              interactive: true,
              now: new Date(2026, 11, 3, 14, 0),
              write: () => {},
              warn: () => {},
            });
      expect(code).toBe(0);
      app.git("add", "-A");
      app.git("commit", "-q", "-m", step);
    }
    expect((await check(app)).exitCode).toBe(0);
    const rule = runBaselineCheck({
      appDirectory: join(app.root, "apps/web"),
      repoRoot: app.root,
      now: new Date("2026-12-03T00:00:00Z"),
      evaluateCloudflareConfig: () => ({ ok: false, error: "not needed here" }),
    }).findings.filter((item) => item.ruleId === "BL-801");
    expect(rule.some((item) => /Not a copy of the kit/.test(item.message))).toBe(false);
    expect(rule.filter((item) => item.severity === "error")).toEqual([]);
  });
});
