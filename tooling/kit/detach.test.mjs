import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import {
  parseRuleBlock,
  validateDetachRecord,
  RULE_BEGIN,
} from "@secretcity/baseline-check/upgradability";
import { detachRecordText, runDetach } from "./detach.mjs";
import { runRemoveRule } from "./remove-rule.mjs";
import { check, inKit, kitRoot, makeApp } from "./upgrade-fixture.mjs";

const APPROVAL = ["--approved-by", "Sam Example", "--reason", "We need our own worker layout."];
// The kit's own decision records take the first numbers, so the first detach record comes after them.
const nextRecord = (app) => {
  const highest = Math.max(
    0,
    ...readdirSync(app.path("decisions")).flatMap((name) => {
      const match = /^(\d{4})-/.exec(name);
      return match ? [Number(match[1])] : [];
    }),
  );
  return `decisions/${String(highest + 1).padStart(4, "0")}-detach-from-kit.md`;
};

// These tests exercise the kit's own files (copier.yml, the snapshot), so they run in the kit and not in an app made from it.
describe.skipIf(!inKit)("kit:detach", { timeout: 60_000 }, () => {
  const apps = [];
  const fresh = (options = {}) => {
    const app = makeApp({ commit: true, ...options });
    apps.push(app);
    return app;
  };
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });

  const run = (app, argv, options = {}) => {
    const out = [];
    const err = [];
    const exitCode = runDetach({
      root: app.root,
      argv,
      now: new Date(2026, 11, 3, 14, 0),
      write: (line) => out.push(line),
      warn: (line) => err.push(line),
      ...options,
    });
    return { exitCode, out: out.join("\n"), err: err.join("\n") };
  };
  // True only when Git sees no changed and no untracked file.
  const clean = (app) =>
    execFileSync("git", ["status", "--porcelain"], { cwd: app.root, encoding: "utf8" }) === "";
  // Every file in the folder (Git's own folder aside), so "unchanged" means byte for byte.
  const tree = (app) => {
    const found = new Map();
    const walk = (folder) => {
      for (const entry of readdirSync(join(app.root, folder), { withFileTypes: true })) {
        const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
        if (path === ".git") continue;
        if (entry.isDirectory()) walk(path);
        else if (entry.isSymbolicLink())
          found.set(path, `link:${readlinkSync(join(app.root, path))}`);
        else found.set(path, readFileSync(join(app.root, path)).toString("base64"));
      }
      if (folder !== "") found.set(`${folder}/`, "dir");
    };
    walk("");
    return found;
  }; // BL-801 is an error for an app that claims baseline 2.0.0 or later, and a warning below.
  const baseline = (app) => {
    // The command line the kit ships; exit 1 when any rule errors.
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

  test.each([
    [[], /needs the person's approval, given as both --approved-by/],
    [["--approved-by", "Sam Example"], /needs the person's approval/],
    [["--reason", "x reason"], /needs the person's approval/],
    [["--approved-by", "", "--reason", "x reason"], /--approved-by is empty/],
    [["--approved-by", "  ", "--reason", "x reason"], /--approved-by is empty/],
    [["--approved-by", "Sam", "--reason", ""], /--reason is empty/],
    [["--approved-by", "Sam\nstatus: x", "--reason", "x reason"], /control or invisible/],
    [["--approved-by", "Sam‮", "--reason", "x reason"], /control or invisible/],
    [["--approved-by", "Sam", "--reason", "one\ntwo"], /control or invisible/],
    [["--approved-by", "---", "--reason", "x reason"], /has no letter/],
    [["--approved-by", "S".repeat(101), "--reason", "x reason"], /longer than 100/],
    [["--approved-by", "Sam", "--reason", "r".repeat(301)], /longer than 300/],
    [["--approved-by", "Claude", "--reason", "x reason"], /names an agent or a tool/],
    [["--approved-by", "the assistant", "--reason", "x reason"], /names an agent or a tool/],
    [["--approved-by", "Sam", "--approved-by", "Pat", "--reason", "x reason"], /given twice/],
    [[...APPROVAL, "--yes"], /Unknown argument --yes/],
    [[...APPROVAL, "--force"], /Unknown argument --force/],
    [[...APPROVAL, "positional"], /Unknown argument positional/],
    [["--approved-by", "--reason", "x reason"], /--approved-by needs a value/],
  ])("it refuses a bad command line and writes nothing: %j", (argv, pattern) => {
    const app = fresh();
    const result = run(app, argv);
    expect(result.exitCode).toBe(2);
    expect(result.err).toMatch(/^kit:detach: refused\./);
    expect(result.err).toMatch(pattern);
    expect(result.out).toBe("");
    expect(clean(app)).toBe(true);
    expect(app.git("diff", "--quiet")).toBe(true);
  });

  test("it runs unattended once both flags are given: the person's approval is the agent's to relay", () => {
    const app = fresh();
    // No terminal check: `runDetach` takes no `interactive` argument, unlike `runRemoveRule`.
    const result = run(app, APPROVAL);
    expect(result.exitCode).toBe(0);
  });

  test("the record holds the date, approver, reason, last tag and what stops working", () => {
    const app = fresh();
    const RECORD = nextRecord(app);
    const result = run(app, APPROVAL);
    expect(result.exitCode).toBe(0);
    expect(result.out).toBe(`kit:detach: this app is now a standalone repository.
Wrote ${RECORD}
Changed kit-app.json ("upstream": "standalone")
Changed .copier-answers.yml (_detached: true)
Changed AGENTS.md (the rule block is now a one-line note)
Review these 4 files with the person and commit them together, as one commit of their own.`);
    const record = app.read(RECORD);
    expect(validateDetachRecord(RECORD, record)).toEqual([]);
    expect(record).toContain("date: 2026-12-03");
    expect(record).toContain('deciders: ["Sam Example"]');
    expect(record).toContain("We need our own worker layout.");
    expect(record).toContain("Approved by Sam Example on 2026-12-03.");
    expect(record).toContain("The last kit release it took is v1.2.0.");
    expect(record).toContain(
      'kit: { repository: "https://github.com/secretcity/secretcity-dev-kit.git", tag: "v1.2.0", commit: "v1.2.0" }',
    );
    for (const stops of ["`copier update`", "`align-app`", "Kit migrations"]) {
      expect(record).toContain(stops);
    }
    expect(record).toContain("## Reversing this");
    expect(record).toContain("Detaching is reversible only by hand.");
  });

  test("kit-app.json becomes standalone and points at the record; nothing else in it changes", () => {
    const app = fresh();
    const RECORD = nextRecord(app);
    const before = JSON.parse(app.read("kit-app.json"));
    run(app, APPROVAL);
    const after = JSON.parse(app.read("kit-app.json"));
    expect(after.upstream).toBe("standalone");
    expect(after.detached).toEqual({ on: "2026-12-03", record: RECORD });
    const { upstream: _a, ...restBefore } = before;
    const { upstream: _b, detached: _c, ...restAfter } = after;
    expect(restAfter).toEqual(restBefore);
    expect(Object.keys(after)).toEqual([...Object.keys(before), "detached"]);
  });

  test("copier answers keep every key and gain _detached", () => {
    const app = fresh({
      answers:
        "# Changes here will be overwritten by Copier\n_commit: v1.2.0\n_src_path: gh:secretcity/secretcity-dev-kit\nforge: github\nname: Chores",
    });
    run(app, APPROVAL);
    expect(app.read(".copier-answers.yml")).toBe(
      "# Changes here will be overwritten by Copier\n_commit: v1.2.0\n_src_path: gh:secretcity/secretcity-dev-kit\nforge: github\nname: Chores\n_detached: true\n",
    );
  });

  test("a copy without answers says so in the record and writes nothing there", () => {
    const app = fresh();
    const RECORD = nextRecord(app);
    app.remove(".copier-answers.yml");
    app.git("add", "-A");
    app.git("commit", "-q", "-m", "no answers");
    const result = run(app, APPROVAL);
    expect(result.exitCode).toBe(0);
    expect(result.out).not.toContain(".copier-answers.yml");
    expect(app.read(RECORD)).toContain("There was no `.copier-answers.yml`");
    expect(validateDetachRecord(RECORD, app.read(RECORD))).toEqual([]);
  });

  test("the rule block becomes the one-line note and nothing else in AGENTS.md changes", () => {
    const app = fresh();
    const RECORD = nextRecord(app);
    const before = app.read("AGENTS.md");
    run(app, APPROVAL);
    const after = app.read("AGENTS.md");
    const note = `<!-- kit-rule:stay-upgradable:detached --> This app left the secretcity dev kit on 2026-12-03 and is now its own standalone repository: it takes no further kit releases. The decision is in ${RECORD}.`;
    expect(parseRuleBlock(after)).toEqual({
      state: "detached",
      line: expect.any(Number),
      on: "2026-12-03",
      record: RECORD,
    });
    expect(after).toContain(`\n${note}\n`);
    expect(after).not.toContain(RULE_BEGIN);
    // The kit's text with the block's lines swapped for the note: nothing the person typed is in it.
    const lines = before.split("\n");
    const begin = lines.indexOf(RULE_BEGIN);
    const end = lines.indexOf("<!-- kit-rule:stay-upgradable:end -->");
    expect(after).toBe([...lines.slice(0, begin), note, ...lines.slice(end + 1)].join("\n"));
    expect(after).not.toContain("Sam Example");
  });

  test("a removed block gets the note under the title", () => {
    const app = fresh();
    expect(
      runRemoveRule({
        root: app.root,
        argv: ["--approved-by", "Sam Example", "--reason", "We keep our own notes."],
        interactive: true,
        now: new Date(2026, 11, 2),
        write: () => {},
        warn: () => {},
      }),
    ).toBe(0);
    app.git("add", "-A");
    app.git("commit", "-q", "-m", "remove the rule");
    const result = run(app, APPROVAL);
    expect(result.exitCode).toBe(0);
    const agents = app.read("AGENTS.md");
    expect(parseRuleBlock(agents).state).toBe("detached");
    const lines = agents.split("\n");
    const title = lines.findIndex((line) => line.startsWith("# "));
    expect(lines[title + 1]).toBe("");
    expect(lines[title + 2]).toMatch(/^<!-- kit-rule:stay-upgradable:detached --> /);
    expect(lines[title + 3]).toBe("");
    // The earlier removal's marker in kit-app.json goes, because only a tracked app has one.
    expect(JSON.parse(app.read("kit-app.json")).ruleRemoved).toBeUndefined();
    expect(app.read("docs/app/decisions/0001-remove-upgrade-rule.md")).toContain(
      "Remove the stay-upgradable rule",
    );
  });

  test("the record number follows the highest in decisions/", () => {
    const app = fresh();
    app.write("decisions/0009-something.md", "x\n");
    app.write("decisions/notes.md", "x\n");
    app.git("add", "-A");
    app.git("commit", "-q", "-m", "records");
    const result = run(app, APPROVAL);
    expect(result.out).toContain("Wrote decisions/0010-detach-from-kit.md");
    expect(JSON.parse(app.read("kit-app.json")).detached.record).toBe(
      "decisions/0010-detach-from-kit.md",
    );
  });

  test("a detached app passes the check, which prints the record, and passes BL-801", async () => {
    const app = fresh();
    const RECORD = nextRecord(app);
    expect(run(app, APPROVAL).exitCode).toBe(0);
    // Edit a kit file and delete the snapshot: a standalone app has nothing to compare.
    app.write("apps/web/worker/entry.ts", "export {};\n");
    app.remove("tooling/kit/kit-files.json");
    const result = await check(app);
    expect(result.exitCode).toBe(0);
    expect(result.out).toBe(
      `kit:upstream-check: The app was detached from the kit, approved by "Sam Example" on 2026-12-03 (${RECORD}). It takes no kit releases, so there is nothing to check.`,
    );
    const json = await check(app, ["--json"]);
    expect(JSON.parse(json.out)).toMatchObject({ mode: "app", state: "standalone", exitCode: 0 });
    expect(baseline(app).filter((item) => item.severity === "error")).toEqual([]);
  });

  test("a detached app without its record fails both the check and BL-801", async () => {
    const app = fresh();
    const RECORD = nextRecord(app);
    expect(run(app, APPROVAL).exitCode).toBe(0);
    app.remove(RECORD);
    const result = await check(app);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain(`the record ${RECORD} does not exist`);
    expect(result.err).toContain("only `vp run kit:detach` writes the record");
    const found = baseline(app).filter((item) => item.severity === "error");
    expect(found.length).toBeGreaterThan(0);
    expect(found.map((item) => item.message).join("\n")).toContain("does not exist");
  });

  test("a hand-set standalone, with no detach, fails the check and BL-801", async () => {
    const app = fresh();
    app.write(
      "kit-app.json",
      JSON.stringify({ ...JSON.parse(app.read("kit-app.json")), upstream: "standalone" }),
    );
    expect((await check(app)).exitCode).toBe(1);
    expect(baseline(app).filter((item) => item.severity === "error").length).toBeGreaterThan(0);
  });

  test("detaching is not removing the rule, and removing the rule is not detaching", () => {
    const app = fresh();
    run(app, APPROVAL);
    app.git("add", "-A");
    app.git("commit", "-q", "-m", "detach");
    // Nothing in the detached app can remove a rule that is not there, and it never set ruleRemoved.
    expect(JSON.parse(app.read("kit-app.json")).ruleRemoved).toBeUndefined();
    const removal = [];
    expect(
      runRemoveRule({
        root: app.root,
        argv: ["--approved-by", "Sam Example", "--reason", "We keep our own notes."],
        interactive: true,
        write: () => {},
        warn: (line) => removal.push(line),
      }),
    ).toBe(1);
    expect(removal.join("\n")).toContain("already standalone");
    // And a second detach refuses.
    const again = run(app, APPROVAL);
    expect(again.exitCode).toBe(1);
    expect(again.err).toContain("This app is already standalone");

    // Removing the rule leaves the app tracked: no record named detach, no `detached`, no `_detached`.
    const other = fresh();
    runRemoveRule({
      root: other.root,
      argv: ["--approved-by", "Sam Example", "--reason", "We keep our own notes."],
      interactive: true,
      write: () => {},
      warn: () => {},
    });
    const manifest = JSON.parse(other.read("kit-app.json"));
    expect(manifest.upstream).toBe("tracked");
    expect(manifest.detached).toBeUndefined();
    expect(other.read(".copier-answers.yml")).not.toContain("_detached");
    expect(other.read("AGENTS.md")).not.toContain("kit-rule:stay-upgradable:detached");
  });

  test("a dry run writes nothing and shows the record", () => {
    const app = fresh();
    const result = run(app, [...APPROVAL, "--dry-run"]);
    expect(result.exitCode).toBe(0);
    expect(result.out).toContain(
      `kit:detach: dry run; nothing written.\nWould write ${nextRecord(app)}\nWould change kit-app.json`,
    );
    expect(result.out).toContain("# Detach from the secretcity dev kit");
    expect(clean(app)).toBe(true);
    expect(app.git("diff", "--quiet")).toBe(true);
  });

  describe("it refuses on the repository's state and writes nothing", () => {
    const expectRefused = (app, pattern, argv = APPROVAL) => {
      const before = ["kit-app.json", "AGENTS.md", ".copier-answers.yml"].map((file) =>
        app.read(file),
      );
      const result = run(app, argv);
      expect(result.exitCode).toBe(1);
      expect(result.err).toMatch(/^kit:detach: refused\./);
      expect(result.err).toMatch(pattern);
      expect(
        ["kit-app.json", "AGENTS.md", ".copier-answers.yml"].map((file) => app.read(file)),
      ).toEqual(before);
      expect(
        readdirSync(app.path("decisions")).filter((name) => name.includes("detach-from-kit")),
      ).toEqual([]);
    };

    test("an uncommitted change or an untracked file", () => {
      const dirty = fresh();
      dirty.write("notes.txt", "x");
      expectRefused(dirty, /Commit or stash your changes first/);
      const edited = fresh();
      edited.edit("README.md", "#", "# ");
      expectRefused(edited, /Commit or stash your changes first/);
    });

    test("a malformed rule block", () => {
      const app = fresh();
      app.write(
        "AGENTS.md",
        app.read("AGENTS.md").replace("<!-- kit-rule:stay-upgradable:end -->", ""),
      );
      app.git("commit", "-qam", "break the block");
      expectRefused(
        app,
        /rule block in AGENTS\.md is malformed: one begin marker and no end marker/,
      );
    });

    test("an unparsable answers file", () => {
      const app = fresh({ answers: "_commit: v1.2.0\n: [unclosed\n" });
      expectRefused(app, /\.copier-answers\.yml is not valid YAML/);
    });

    test("a missing or invalid manifest, the kit itself and a folder that is not a repository", () => {
      const invalid = fresh();
      invalid.write("kit-app.json", "{}\n");
      invalid.git("commit", "-qam", "bad manifest");
      expectRefused(invalid, /kit-app\.json is invalid/);

      const missing = fresh();
      missing.remove("kit-app.json");
      missing.git("add", "-A");
      missing.git("commit", "-q", "-m", "no manifest");
      expect(run(missing, APPROVAL).err).toContain(
        "kit-app.json is missing or both manifests are here",
      );

      const kit = fresh();
      kit.edit(
        "service.yaml",
        "repository: example/app-fixture",
        "repository: secretcity/secretcity-dev-kit",
      );
      kit.write("copier.yml", "_subdirectory: x\n");
      kit.remove("kit-app.json");
      kit.remove(".copier-answers.yml");
      expect(run(kit, APPROVAL).err).toContain("this is the kit itself");
    });

    test("an overlay", () => {
      const app = fresh();
      app.edit(
        "service.yaml",
        "repository: example/app-fixture",
        "repository: secretcity/secretcity-dev-kit",
      );
      // In CI, GITHUB_REPOSITORY must equal the repository the overlay declares.
      const own = process.env.GITHUB_REPOSITORY || "acme/overlay";
      app.write("kit-overlay.json", `{ "repository": "${own}" }\n`);
      app.remove("kit-app.json");
      expect(run(app, APPROVAL).err).toContain("this is an overlay");
    });

    test("decisions as a symbolic link", () => {
      const app = fresh();
      app.remove("decisions");
      app.git("add", "-A");
      app.git("commit", "-q", "-m", "x");
      symlinkSync("docs", join(app.root, "decisions"));
      app.git("add", "-A");
      app.git("commit", "-q", "-m", "link");
      expectRefused(app, /decisions is a symbolic link/);
    });
  });

  test("it refuses when the clock is before the earliest date the check accepts, and writes nothing", () => {
    const app = fresh();
    const result = run(app, APPROVAL, { now: new Date(1970, 0, 1) });
    expect(result.exitCode).toBe(1);
    expect(result.err).toMatch(/^kit:detach: refused\. This computer's date reads 1970-01-01/);
    expect(clean(app)).toBe(true);
  });

  test("the clean() helper sees an untracked file and a changed file", () => {
    const app = fresh();
    expect(clean(app)).toBe(true);
    app.write("decisions/0099-detach-from-kit.md", "x\n");
    expect(clean(app)).toBe(false);
    app.remove("decisions/0099-detach-from-kit.md");
    expect(clean(app)).toBe(true);
    app.edit("README.md", "#", "# ");
    expect(clean(app)).toBe(false);
  });

  test("the record's date and kit-app.json detached.on are the same day", () => {
    const app = fresh();
    run(app, APPROVAL);
    const { on, record } = JSON.parse(app.read("kit-app.json")).detached;
    expect(on).toBe("2026-12-03");
    expect(app.read(record)).toContain(`date: ${on}\n`);
    expect(app.read("AGENTS.md")).toContain(`left the secretcity dev kit on ${on} `);
  });

  test("an answers file that says _detached: false says _detached: true after the detach", () => {
    const app = fresh({
      answers:
        "_commit: v1.2.0\n_src_path: gh:secretcity/secretcity-dev-kit\n_detached: false\nforge: github\n",
    });
    expect(run(app, APPROVAL).exitCode).toBe(0);
    expect(app.read(".copier-answers.yml")).toBe(
      "_commit: v1.2.0\n_src_path: gh:secretcity/secretcity-dev-kit\n_detached: true\nforge: github\n",
    );
    const flow = fresh({ answers: "_commit: v1.2.0\n{ _detached: false }\n" });
    expect(run(flow, APPROVAL).exitCode).toBe(1);
  });

  describe("a write that fails leaves the tree as it was, and the command refuses instead of throwing", () => {
    // Fails the n-th call (counted over writes and renames together) with the error a full disk gives.
    const failingAt = (target) => {
      let calls = 0;
      const count =
        (real) =>
        (...args) => {
          calls += 1;
          if (calls === target)
            throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
          return real(...args);
        };
      return {
        mkdirSync: count(mkdirSync),
        writeFileSync: count(writeFileSync),
        renameSync: count(renameSync),
      };
    };

    // A run writes the record, three temporary files and three renames: calls 1 to 7 (the decisions
    // folder exists in the kit's copy, so no call makes it).
    test.each([1, 2, 3, 4, 5, 6, 7])("the %i-th call fails", (target) => {
      const app = fresh();
      const before = tree(app);
      const result = run(app, APPROVAL, { fileSystem: failingAt(target) });
      expect(result.exitCode).toBe(1);
      expect(result.err).toMatch(/^kit:detach: refused\. The detach failed \(ENOSPC/);
      expect(result.err).toContain("Nothing was changed.");
      expect(result.out).toBe("");
      expect(tree(app)).toEqual(before);
      expect(clean(app)).toBe(true);
    });

    test("a failure creating the decisions folder removes it again", () => {
      const app = fresh();
      app.remove("decisions");
      app.git("add", "-A");
      app.git("commit", "-q", "-m", "no decisions");
      const before = tree(app);
      const result = run(app, APPROVAL, { fileSystem: failingAt(4) });
      expect(result.exitCode).toBe(1);
      expect(tree(app)).toEqual(before);
    });

    test("a real obstacle (a folder where a temporary file goes) refuses and changes nothing", () => {
      const app = fresh();
      mkdirSync(app.path(`AGENTS.md.tmp-${process.pid}`));
      const before = tree(app);
      const result = run(app, APPROVAL);
      expect(result.exitCode).toBe(1);
      expect(result.err).toMatch(/^kit:detach: refused\./);
      expect(tree(app)).toEqual(before);
    });
  });

  test("when the rollback fails too, the message names every path left behind and does not say nothing changed", () => {
    const app = fresh();
    const expected = nextRecord(app);
    let renames = 0;
    const fileSystem = {
      renameSync(from, to) {
        renames += 1;
        if (renames === 3) throw new Error("EIO: rename failed");
        return renameSync(from, to);
      },
      // Putting kit-app.json back fails; so does removing the record.
      writeFileSync(path, ...rest) {
        if (String(path).includes("/kit-app.json.restore-"))
          throw new Error("EROFS: read-only file system");
        return writeFileSync(path, ...rest);
      },
      rmSync(path, ...rest) {
        if (String(path).includes("-detach-from-kit.md"))
          throw new Error("EROFS: read-only file system");
        return rmSync(path, ...rest);
      },
    };
    const result = run(app, APPROVAL, { fileSystem });
    expect(result.exitCode).toBe(1);
    expect(result.err).toMatch(/^kit:detach: refused\. The detach failed \(EIO: rename failed\)/);
    expect(result.err).toContain("kit-app.json");
    expect(result.err).toContain(expected);
    expect(result.err).not.toContain("Nothing was changed");
    // The temporary files are gone either way.
    expect(readdirSync(app.root).filter((name) => name.includes(".tmp-"))).toEqual([]);
  });

  test("a rollback puts back bytes that are not UTF-8, and a detach keeps them", () => {
    const answers = Buffer.concat([
      Buffer.from("# Caf"),
      Buffer.from([0xe9]),
      Buffer.from(
        "\n_commit: v1.2.0\n_src_path: gh:secretcity/secretcity-dev-kit\nforge: github\n",
      ),
    ]);
    const app = fresh();
    writeFileSync(app.path(".copier-answers.yml"), answers);
    app.git("commit", "-qam", "answers with a Latin-1 comment");
    let renames = 0;
    const failing = {
      renameSync(from, to) {
        renames += 1;
        if (renames === 3) throw new Error("EIO: rename failed");
        return renameSync(from, to);
      },
    };
    expect(run(app, APPROVAL, { fileSystem: failing }).exitCode).toBe(1);
    expect(readFileSync(app.path(".copier-answers.yml")).equals(answers)).toBe(true);
    // And a detach that works leaves the same bytes, with the one line added.
    expect(run(app, APPROVAL).exitCode).toBe(0);
    expect(
      readFileSync(app.path(".copier-answers.yml")).equals(
        Buffer.concat([answers, Buffer.from("_detached: true\n")]),
      ),
    ).toBe(true);
  });

  test("a full disk (a write that puts some bytes down, then throws) leaves no file behind", () => {
    for (const target of [1, 2, 3, 4]) {
      const app = fresh();
      let calls = 0;
      const fileSystem = {
        writeFileSync(path, text, options) {
          calls += 1;
          if (calls === target) {
            writeFileSync(path, String(text).slice(0, 10), options);
            throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
          }
          return writeFileSync(path, text, options);
        },
      };
      const before = tree(app);
      const result = run(app, APPROVAL, { fileSystem });
      expect(result.exitCode).toBe(1);
      expect(result.err).toContain("Nothing was changed.");
      expect(tree(app)).toEqual(before);
    }
  });

  test("a recopy over a detached app puts the rule block back, and the check then fails", async () => {
    const app = fresh();
    const kitAgents = app.read("AGENTS.md");
    const kitAnswers = app.read(".copier-answers.yml");
    expect(run(app, APPROVAL).exitCode).toBe(0);
    // What `copier recopy --overwrite` does: the kit's files over the app's, `_detached` gone.
    app.write("AGENTS.md", kitAgents);
    app.write(".copier-answers.yml", kitAnswers);
    const result = await check(app);
    expect(result.exitCode).toBe(1);
    expect(result.err).toContain("rule block");
  });

  test("markdown and front matter in the values stay text", () => {
    for (const reason of [
      "<!-- kit-rule:stay-upgradable:begin -->",
      "[link](javascript:alert(1))",
      "| a | b |",
      "# heading",
      "- item",
      "`code`",
      'x", "y',
      "---",
    ]) {
      const text = detachRecordText({
        date: "2026-12-03",
        approvedBy: 'Sam "Quote" <Example>',
        reason,
        kit: { repository: "https://github.com/o/r.git", tag: "v1.2.0" },
      });
      expect(validateDetachRecord("decisions/0005-detach-from-kit.md", text)).toEqual([]);
      const lines = text.split("\n");
      expect(lines.filter((line) => line.startsWith("<!-- kit-rule"))).toEqual([]);
      expect(
        lines.filter((line) => /^#{1,6} /.test(line)).map((line) => line.replace(/^(#+) .*/, "$1"))
          .length,
      ).toBe(5);
      expect(text).toContain('deciders: ["Sam \\"Quote\\" <Example>"]');
    }
  });
});
