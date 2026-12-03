// The upgrade check (kit:upstream-check) and baseline rule BL-801 read the same files through the same
// module, so they must agree on every state: where one fails, the other does too. Each row builds
// one state in a throwaway app and runs both.
import { mkdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runBaselineCheck } from "@secretcity/baseline-check";
import { RULE_BEGIN, RULE_END } from "@secretcity/baseline-check/upgradability";
import { runDetach } from "./detach.mjs";
import { runRemoveRule } from "./remove-rule.mjs";
import {
  check,
  DETACH_NOTE,
  DETACH_RECORD,
  detachApp,
  inKit,
  makeApp,
  RECORD,
} from "./upgrade-fixture.mjs";

const REMOVAL = "docs/app/decisions/0001-remove-upgrade-rule.md";
const DETACH = "decisions/0005-detach-from-kit.md";

const bl801 = (app) =>
  runBaselineCheck({
    appDirectory: join(app.root, "apps/web"),
    repoRoot: app.root,
    now: new Date("2026-12-03T00:00:00Z"),
    evaluateCloudflareConfig: () => ({ ok: false, error: "not needed here" }),
  }).findings.filter((item) => item.ruleId === "BL-801");

const withoutBlock = (text) =>
  text.slice(0, text.indexOf(RULE_BEGIN)) +
  text.slice(text.indexOf(RULE_END) + RULE_END.length + 1);
const setManifest = (app, change) =>
  app.write(
    "kit-app.json",
    `${JSON.stringify({ ...JSON.parse(app.read("kit-app.json")), ...change }, null, 2)}\n`,
  );
const removeBlock = (app) => app.write("AGENTS.md", withoutBlock(app.read("AGENTS.md")));
const linkFolder = (app, folder) => {
  mkdirSync(join(app.root, "elsewhere"), { recursive: true });
  mkdirSync(join(app.root, folder, ".."), { recursive: true });
  symlinkSync(join(app.root, "elsewhere"), join(app.root, folder));
};

// The states the commands themselves write: a real run of each, from a committed copy.
const commit = (app, message) => {
  app.git("add", "-A");
  app.git("commit", "-q", "-m", message);
};
const quiet = { write: () => {}, warn: () => {} };
const detachForReal = (app) => {
  commit(app, "copy");
  const exitCode = runDetach({
    root: app.root,
    argv: ["--approved-by", "Sam Example", "--reason", "We need our own worker layout."],
    now: new Date(2026, 11, 3, 14, 0),
    ...quiet,
  });
  if (exitCode !== 0) throw new Error(`kit:detach exited ${exitCode}`);
};
const removeRuleForReal = (app) => {
  commit(app, "copy");
  const exitCode = runRemoveRule({
    root: app.root,
    argv: ["--approved-by", "Sam Example", "--reason", "We keep our own notes."],
    interactive: true,
    now: new Date(2026, 11, 3, 14, 0),
    ...quiet,
  });
  if (exitCode !== 0) throw new Error(`kit:remove-rule exited ${exitCode}`);
};

/** [name, build, fails] */
const states = [
  ["tracked with the block", () => {}, false],
  ["tracked, block removed, no record", (app) => removeBlock(app), true],
  [
    "tracked, block removed, valid record",
    (app) => {
      removeBlock(app);
      app.write(REMOVAL, RECORD());
      setManifest(app, { ruleRemoved: { on: "2026-12-03", record: REMOVAL } });
    },
    false,
  ],
  [
    "tracked, block removed, record names an agent",
    (app) => {
      removeBlock(app);
      app.write(REMOVAL, RECORD("Claude"));
      setManifest(app, { ruleRemoved: { on: "2026-12-03", record: REMOVAL } });
    },
    true,
  ],
  [
    "tracked, block removed, record dated another day than ruleRemoved.on",
    (app) => {
      removeBlock(app);
      app.write(REMOVAL, RECORD());
      setManifest(app, { ruleRemoved: { on: "2026-12-04", record: REMOVAL } });
    },
    true,
  ],
  [
    "tracked, block removed, record folder is a symbolic link",
    (app) => {
      removeBlock(app);
      linkFolder(app, "docs/app/decisions");
      app.write("elsewhere/0001-remove-upgrade-rule.md", RECORD());
      setManifest(app, { ruleRemoved: { on: "2026-12-03", record: REMOVAL } });
    },
    true,
  ],
  [
    "tracked, block present, valid removal record",
    (app) => {
      app.write(REMOVAL, RECORD());
      setManifest(app, { ruleRemoved: { on: "2026-12-03", record: REMOVAL } });
    },
    false,
  ],
  [
    "tracked, block present, removal record missing",
    (app) => setManifest(app, { ruleRemoved: { on: "2026-12-03", record: REMOVAL } }),
    true,
  ],
  [
    "tracked, block malformed",
    (app) => app.write("AGENTS.md", app.read("AGENTS.md").replace(RULE_END, "")),
    true,
  ],
  [
    "tracked with a detached note",
    (app) => app.write("AGENTS.md", `${DETACH_NOTE()}\n${withoutBlock(app.read("AGENTS.md"))}`),
    true,
  ],
  ["after a real kit:detach", detachForReal, false],
  [
    "after a real kit:detach, with the record deleted",
    (app) => {
      detachForReal(app);
      app.remove(JSON.parse(app.read("kit-app.json")).detached.record);
    },
    true,
  ],
  [
    "after a real kit:detach, with the rule block put back",
    (app) => {
      const kitAgents = makeApp();
      const block = kitAgents.read("AGENTS.md");
      kitAgents.dispose();
      detachForReal(app);
      app.write("AGENTS.md", block);
    },
    true,
  ],
  [
    "after a real kit:remove-rule and then a real kit:detach",
    (app) => {
      removeRuleForReal(app);
      detachForReal(app);
    },
    false,
  ],
  ["after a real kit:remove-rule", removeRuleForReal, false],
  ["standalone, note, valid record", (app) => app.write(detachApp(app), DETACH_RECORD()), false],
  ["standalone, note, no record", (app) => detachApp(app), true],
  [
    "standalone, record dated another day than detached.on",
    (app) => app.write(detachApp(app, { on: "2026-12-04" }), DETACH_RECORD()),
    true,
  ],
  [
    "standalone but the rule block is still there",
    (app) => {
      app.write(detachApp(app), DETACH_RECORD());
      const before = app.read("AGENTS.md");
      app.write("AGENTS.md", before.replace(DETACH_NOTE(), "<!-- placeholder -->"));
      // Put the kit's block back where the note was.
      const kitAgents = makeApp();
      app.write("AGENTS.md", kitAgents.read("AGENTS.md"));
      kitAgents.dispose();
    },
    true,
  ],
  [
    "standalone, note names another record",
    (app) => {
      app.write(detachApp(app), DETACH_RECORD());
      app.write(
        "AGENTS.md",
        app
          .read("AGENTS.md")
          .replace(DETACH_NOTE(), DETACH_NOTE("2026-12-03", "decisions/0006-detach-from-kit.md")),
      );
    },
    true,
  ],
  [
    "standalone, rule block malformed",
    (app) => {
      app.write(detachApp(app), DETACH_RECORD());
      app.write("AGENTS.md", `${app.read("AGENTS.md")}\n<!-- kit-rule:stay-upgradable:begin -->\n`);
    },
    true,
  ],
  [
    "standalone, no note and no block",
    (app) => {
      app.write(detachApp(app), DETACH_RECORD());
      app.write("AGENTS.md", app.read("AGENTS.md").replace(DETACH_NOTE(), ""));
    },
    false,
  ],
  [
    "standalone, record folder is a symbolic link",
    (app) => {
      detachApp(app);
      app.remove("decisions");
      linkFolder(app, "decisions");
      app.write("elsewhere/0005-detach-from-kit.md", DETACH_RECORD());
    },
    true,
  ],
  ["an invalid manifest", (app) => app.write("kit-app.json", "{}"), true],
  [
    "both manifests",
    (app) =>
      app.write(
        "kit-overlay.json",
        '{ "repository": "acme/kit-overlay", "core": { "tag": "v1.2.0" }, "paths": [] }',
      ),
    true,
  ],
];

describe.skipIf(!inKit)("the check and BL-801 agree", () => {
  const apps = [];
  afterEach(() => {
    for (const app of apps.splice(0)) app.dispose();
  });

  test.each(states)("%s", async (_name, build, fails) => {
    const app = makeApp();
    apps.push(app);
    build(app);
    const checker = await check(app);
    const rule = bl801(app);
    expect(checker.exitCode === 1, `check: ${checker.err}${checker.out}`).toBe(fails);
    expect(
      rule.some((item) => item.severity === "error"),
      `BL-801: ${JSON.stringify(rule)}`,
    ).toBe(fails);
  });
});
