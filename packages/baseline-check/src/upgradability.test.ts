import { describe, expect, test } from "vite-plus/test";
import {
  checkFreeText,
  checkPathEntry,
  DEFAULT_PATHS,
  DEFAULT_VALUES,
  detectKitMode,
  isKitRepository,
  parseKitApp,
  parseRuleBlock,
  RULE_BEGIN,
  RULE_END,
  validateDetachRecord,
} from "./upgradability.ts";

const kitFiles = [
  "migrations/0001_users_and_app_settings.sql",
  "migrations/9003_baseline_assistant_panel.sql",
  "packages/ui/themes/secretcity/tokens.json",
  "apps/web/src/routes/__root.tsx",
];

const manifest = (changes: Record<string, unknown> = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    upstream: "tracked",
    kit: { repository: "https://github.com/secretcity/secretcity-dev-kit.git", tag: "v2.0.0" },
    paths: [...DEFAULT_PATHS],
    values: DEFAULT_VALUES,
    ...changes,
  });
const problemsOf = (text: string) => {
  const parsed = parseKitApp(text, { kitFiles });
  return parsed.ok ? [] : parsed.problems;
};

describe("kit-app.json", () => {
  test("the default manifest is exactly the frozen one, and it is valid", () => {
    expect(DEFAULT_PATHS).toHaveLength(12);
    expect(DEFAULT_PATHS[0]).toBe("AGENTS.app.md");
    expect(DEFAULT_PATHS.at(-1)).toBe("migrations/");
    expect(Object.keys(DEFAULT_VALUES)).toEqual([
      "service.yaml",
      "package.json",
      "apps/web/package.json",
      "pnpm-workspace.yaml",
    ]);
    expect(parseKitApp(manifest(), { kitFiles }).ok).toBe(true);
  });

  const escapes: string[] = [
    "../outside",
    "apps/web/src/app/../../worker/entry.ts",
    "migrations/..",
    "./README.md",
    "apps/web/src/app/./x.ts",
    "apps//web/src/app/",
    "/etc/passwd",
    "~/x",
    "C:/x",
    "\\\\server\\share",
    "apps\\web\\worker\\entry.ts",
    "apps/web/src/app/ ",
    " apps/web/src/app/",
    "apps/web/src/app/\t",
    "apps/web/src/app\u0000/",
    "apps/web/src/app\n/",
    "apps/web/src/app\u200b/",
    "\u202eapps/web/src/app/",
    "apps/web/src/app\ufeff/",
    "apps/web/src/\u0430pp/",
    "apps/web/src/app\u2215",
    "apps\uff0fweb/src/app/",
    "AGENTS\u2024app.md",
    "Apps/Web/Worker/Entry.ts",
    "APPS/WEB/SRC/APP/",
    "*",
    "**",
    "apps/web/src/routes/*.tsx",
    "apps/web/src/app/[a-z]/",
    "",
    "/",
    ".",
    "./",
    `${"a".repeat(201)}`,
  ];
  test.each(escapes)(
    "a path entry that escapes or is not what it looks like is refused: %j",
    (entry) => {
      expect(checkPathEntry(entry, kitFiles).length).toBeGreaterThan(0);
      expect(problemsOf(manifest({ paths: [entry] })).length).toBeGreaterThan(0);
    },
  );

  const claims = [
    "tooling/kit/",
    "tooling/",
    "packages/",
    "packages/ui/",
    "packages/baseline-check/src/",
    "skills/",
    ".claude/",
    ".github/",
    ".gitlab-ci.yml",
    "AGENTS.md",
    "CHANGELOG.md",
    "kit-app.json",
    "tooling/kit/kit-files.json",
    "apps/web/worker/entry.ts",
    "apps/web/worker/",
    "apps/web/src/",
    "apps/web/",
    "apps/",
    "apps/reference/",
    "apps/web/src/lib/navigation.ts",
    "apps/web/src/routes/__root.tsx",
    "apps/web/src/routes/profile.tsx",
    "apps/web/src/routes/admin.users.tsx",
    "apps/web/src/routes/admin.",
    "apps/web/src/routes/profile.lazy.tsx",
    "apps/web/src/routes/profile/index.tsx",
    "apps/web/src/routes/__root.lazy.tsx",
    "apps/WEB/",
    "apps/Reference/x.ts",
    "packages/ui/themes/Secretcity/",
    "kit-app.json",
    "tooling/kit/kit-files.json",
    "migrations/0001_users_and_app_settings.sql",
    "migrations/9003_baseline_assistant_panel.sql",
    "migrations/9100_app.sql",
    "packages/ui/themes/secretcity/",
    "packages/ui/themes/",
    "packages/ui/themes/acme/tokens.json",
  ];
  test.each(claims)("a path entry that claims a kit file is refused: %s", (entry) => {
    expect(checkPathEntry(entry, kitFiles).length).toBeGreaterThan(0);
  });

  test.each([
    "apps/web/src/routes/",
    "migrations/",
    "migrations/0005_chores.sql",
    "packages/ui/themes/acme/",
    "apps/ingest/",
    "LICENSE",
  ])("a path entry that is the app's is allowed: %s", (entry) => {
    expect(checkPathEntry(entry, kitFiles)).toEqual([]);
  });

  test("too many, duplicate and case-variant entries, and an oversized file, are refused", () => {
    expect(
      problemsOf(manifest({ paths: Array.from({ length: 201 }, (_, at) => `apps/a${at}/`) })),
    ).not.toEqual([]);
    expect(problemsOf(manifest({ paths: ["docs/app/", "docs/app/"] }))).not.toEqual([]);
    expect(problemsOf(manifest({ paths: ["AGENTS.app.md", "agents.app.md"] }))).not.toEqual([]);
    expect(problemsOf(`${manifest()}${" ".repeat(64 * 1024)}`)).not.toEqual([]);
  });

  test("a link in or above an owned folder is refused", () => {
    const parsed = parseKitApp(manifest({ paths: ["docs/app/"] }), {
      kitFiles,
      isLink: (path) => path === "docs",
    });
    expect(parsed.ok).toBe(false);
  });

  const shapes: [string, string][] = [
    ["upstream Tracked", manifest({ upstream: "Tracked" })],
    ["upstream with a space", manifest({ upstream: "standalone " })],
    ["upstream missing", manifest({ upstream: undefined })],
    ["schemaVersion 2", manifest({ schemaVersion: 2 })],
    ["schemaVersion missing", manifest({ schemaVersion: undefined })],
    ["unknown key", manifest({ force: true })],
    [
      "unknown kit key",
      manifest({ kit: { repository: "https://github.com/x/y.git", tag: "v2.0.0", remote: "x" } }),
    ],
    ["duplicate keys", `{"upstream":"standalone","upstream":"tracked"}`],
    ["comment", `// c\n${manifest()}`],
    ["byte-order mark", `\ufeff${manifest()}`],
    ["tag latest", manifest({ kit: { repository: "https://github.com/x/y.git", tag: "latest" } })],
    ["tag main", manifest({ kit: { repository: "https://github.com/x/y.git", tag: "main" } })],
    ["tag v2", manifest({ kit: { repository: "https://github.com/x/y.git", tag: "v2" } })],
    ["tag empty", manifest({ kit: { repository: "https://github.com/x/y.git", tag: "" } })],
    [
      "credential in the repository",
      manifest({ kit: { repository: "https://user:token@github.com/x/y.git", tag: "v2.0.0" } }),
    ],
    [
      "http repository",
      manifest({ kit: { repository: "http://github.com/x/y.git", tag: "v2.0.0" } }),
    ],
    ["file repository", manifest({ kit: { repository: "file:///x/y", tag: "v2.0.0" } })],
    ["local repository", manifest({ kit: { repository: "/Users/me/kit", tag: "v2.0.0" } })],
    [
      "query in the repository",
      manifest({ kit: { repository: "https://github.com/x/y.git?ref=main", tag: "v2.0.0" } }),
    ],
    [
      "space in the repository",
      manifest({ kit: { repository: "https://github.com/x y.git", tag: "v2.0.0" } }),
    ],
    ["values naming a kit script", manifest({ values: { "tooling/kit/deploy.mjs": ["x"] } })],
    ["values naming entry.ts", manifest({ values: { "apps/web/worker/entry.ts": ["x"] } })],
    ["values naming AGENTS.md", manifest({ values: { "AGENTS.md": ["x"] } })],
    ...[
      "baseline",
      "baseline.version",
      "schemaVersion",
      "kind",
      "cloudflare.configPath",
      "__proto__",
      "a..b",
      "",
    ].map((key): [string, string] => [
      `service.yaml key ${JSON.stringify(key)}`,
      manifest({ values: { "service.yaml": [key] } }),
    ]),
    ["a key twice", manifest({ values: { "service.yaml": ["id", "id"] } })],
    [
      "dependencies not additive",
      manifest({ values: { "apps/web/package.json": ["dependencies"] } }),
    ],
    ["scripts", manifest({ values: { "apps/web/package.json": ["scripts"] } })],
    [
      "detached while tracked",
      manifest({ detached: { on: "2026-12-03", record: "decisions/0005-detach-from-kit.md" } }),
    ],
    ["standalone without detached", manifest({ upstream: "standalone" })],
    ...[
      "../AGENTS.md",
      "decisions/../AGENTS.md",
      "decisions/5-detach-from-kit.md",
      "docs/app/decisions/0005-detach-from-kit.md",
    ].map((record): [string, string] => [
      `record ${record}`,
      manifest({ upstream: "standalone", detached: { on: "2026-12-03", record } }),
    ]),
  ];
  test.each(shapes)("an invalid manifest is refused: %s", (_name, text) => {
    expect(problemsOf(text).length).toBeGreaterThan(0);
  });

  test("a problem never echoes a credential", () => {
    const problems = problemsOf(
      manifest({ kit: { repository: "https://user:s3cret@github.com/x/y.git", tag: "v2.0.0" } }),
    );
    expect(problems.join(" ")).not.toContain("s3cret");
  });

  test("a standalone manifest with its record, and a tracked one with ruleRemoved, are valid", () => {
    expect(
      parseKitApp(
        manifest({
          upstream: "standalone",
          detached: { on: "2026-12-03", record: "decisions/0005-detach-from-kit.md" },
        }),
        { kitFiles },
      ).ok,
    ).toBe(true);
    expect(
      parseKitApp(
        manifest({
          ruleRemoved: {
            on: "2026-12-03",
            record: "docs/app/decisions/0001-remove-upgrade-rule.md",
          },
        }),
        { kitFiles },
      ).ok,
    ).toBe(true);
    expect(
      problemsOf(
        manifest({
          ruleRemoved: { on: "2026-12-03", record: "decisions/0001-remove-upgrade-rule.md" },
        }),
      ),
    ).not.toEqual([]);
  });
});

describe("detectKitMode", () => {
  const evidence = {
    serviceRepository: "secretcity/secretcity-dev-kit",
    snapshotRepository: "https://github.com/secretcity/secretcity-dev-kit.git",
    overlayRepository: "acme/kit-overlay",
  };
  const mode = (...files: string[]) => detectKitMode((path) => files.includes(path), evidence);
  test("picks conflict, overlay, app, kit, missing and none", () => {
    expect(mode("kit-overlay.json", "kit-app.json")).toBe("conflict");
    expect(mode("kit-overlay.json")).toBe("overlay");
    expect(mode("kit-app.json", "copier.yml")).toBe("app");
    expect(mode("copier.yml")).toBe("kit");
    expect(mode("copier.yml", ".copier-answers.yml")).toBe("app-missing-manifest");
    expect(mode(".copier-answers.yml")).toBe("app-missing-manifest");
    expect(mode("tooling/kit/kit-files.json")).toBe("app-missing-manifest");
    expect(mode("package.json")).toBe("none");
  });

  test("the kit and an overlay need the repository's own evidence; deleting the manifest cannot fake it", () => {
    const files =
      (...names: string[]) =>
      (path: string) =>
        names.includes(path);
    const app = { ...evidence, serviceRepository: "example/their-app" };
    expect(detectKitMode(files("copier.yml"), app)).toBe("app-missing-manifest");
    expect(detectKitMode(files("kit-overlay.json"), app)).toBe("app-missing-manifest");
    expect(detectKitMode(files("copier.yml"))).toBe("app-missing-manifest");
    expect(detectKitMode(files("copier.yml"), { ...evidence, snapshotRepository: undefined })).toBe(
      "app-missing-manifest",
    );
    // In GitHub Actions the repository running the check must be the same one.
    expect(
      detectKitMode(files("copier.yml"), {
        ...evidence,
        githubRepository: "secretcity/secretcity-dev-kit",
      }),
    ).toBe("kit");
    expect(
      detectKitMode(files("copier.yml"), { ...evidence, githubRepository: "example/their-app" }),
    ).toBe("app-missing-manifest");
    // An overlay declares its own repository; in GitHub Actions that is the repository running the check.
    const overlay = (changes: object) =>
      detectKitMode((path) => path === "kit-overlay.json", { ...evidence, ...changes });
    expect(overlay({ githubRepository: "acme/kit-overlay" })).toBe("overlay");
    expect(overlay({ githubRepository: "example/their-app" })).toBe("app-missing-manifest");
    expect(overlay({ overlayRepository: undefined })).toBe("app-missing-manifest");
    expect(overlay({ serviceRepository: "example/their-app" })).toBe("app-missing-manifest");
    expect(overlay({ githubRepository: "secretcity/secretcity-dev-kit" })).toBe(
      "app-missing-manifest",
    );
    expect(
      isKitRepository({ ...evidence, serviceRepository: "SecretCity/Secretcity-Dev-Kit" }),
    ).toBe(true);
  });
});

const block = [RULE_BEGIN, "", "## Stay upgradable", "", "Body.", RULE_END].join("\n");
const document = (middle: string) => `# App\n\nIntro.\n\n${middle}\n\n## Name\n\nText.\n`;

describe("the rule block", () => {
  test("a well-formed block is present, whatever the newlines and byte-order mark", () => {
    const parsed = parseRuleBlock(document(block));
    expect(parsed).toMatchObject({ state: "present", beginLine: 5, endLine: 10 });
    expect(parseRuleBlock(`\ufeff${document(block).replaceAll("\n", "\r\n")}`).state).toBe(
      "present",
    );
  });

  test("a clean removal is removed", () => {
    expect(parseRuleBlock("# App\n\nIntro.\n").state).toBe("removed");
  });

  test("a missing AGENTS.md is malformed, never removed", () => {
    expect(parseRuleBlock(undefined)).toMatchObject({ state: "malformed" });
  });

  const malformed: [string, string][] = [
    ["begin without end", document(block.replace(RULE_END, ""))],
    ["end without begin", document(block.replace(RULE_BEGIN, ""))],
    ["two begins", document(`${RULE_BEGIN}\n${block}`)],
    ["two ends", document(`${block}\n${RULE_END}`)],
    ["the block twice", document(`${block}\n${block}`)],
    ["end before begin", document(`${RULE_END}\nBody\n${RULE_BEGIN}`)],
    ["indented begin", document(block.replace(RULE_BEGIN, `  ${RULE_BEGIN}`))],
    ["trailing space", document(block.replace(RULE_BEGIN, `${RULE_BEGIN} `))],
    ["inside a list item", document(block.replace(RULE_BEGIN, `- ${RULE_BEGIN}`))],
    [
      "non-breaking hyphen",
      document(block.replace("stay-upgradable:begin", "stay\u2011upgradable:begin")),
    ],
    ["upper case", document(block.replace("kit-rule", "KIT-RULE"))],
    ["zero-width space", document(block.replace(":begin -->", ":begin\u200b -->"))],
    [
      "fullwidth brackets",
      document(block.replace(RULE_BEGIN, "\uff1c!-- kit-rule:stay-upgradable:begin --\uff1e")),
    ],
    ["markers deleted, body left", document("## Stay upgradable\n\nBody.")],
    ["the heading alone", document("## Stay upgradable")],
    [
      "both markers turned into lookalikes",
      document(
        block
          .replace("kit-rule:stay-upgradable:begin", "kit\u2011rule:stay-upgradable:begin")
          .replace("kit-rule:stay-upgradable:end", "kit\u2011rule:stay-upgradable:end"),
      ),
    ],
    [
      "a detached note and the block",
      document(
        `${block}\n<!-- kit-rule:stay-upgradable:detached --> This app left the secretcity dev kit on 2026-12-03 and is now its own standalone repository: it takes no further kit releases. The decision is in decisions/0005-detach-from-kit.md.`,
      ),
    ],
    [
      "a detached note not in the kit's form",
      document("<!-- kit-rule:stay-upgradable:detached --> This app left on a day."),
    ],
  ];
  test.each(malformed)(
    "a removal that leaves markers, body or lookalikes is malformed: %s",
    (_name, text) => {
      expect(parseRuleBlock(text).state).toBe("malformed");
    },
  );

  test("the detached note is detached", () => {
    const note =
      "<!-- kit-rule:stay-upgradable:detached --> This app left the secretcity dev kit on 2026-12-03 and is now its own standalone repository: it takes no further kit releases. The decision is in decisions/0005-detach-from-kit.md.";
    expect(parseRuleBlock(document(note))).toMatchObject({
      state: "detached",
      on: "2026-12-03",
      record: "decisions/0005-detach-from-kit.md",
    });
  });
});

describe("free text and the detach record", () => {
  test.each([
    ["approved-by", ""],
    ["approved-by", "   "],
    ["approved-by", "\t"],
    ["reason", " \u00a0 "],
    ["approved-by", "Sam\nstatus: rejected"],
    ["approved-by", "Sam\r"],
    ["approved-by", "Sam\u0000"],
    ["approved-by", "\u001b[31mSam"],
    ["reason", "one\ntwo"],
    ["approved-by", "Sam\u200b"],
    ["approved-by", "\u202eSam"],
    ["approved-by", "Sam\u2028x"],
    ["approved-by", "\ufeffSam"],
    ["approved-by", "---"],
    ["reason", "!!!"],
    ["approved-by", "x".repeat(101)],
    ["reason", "x".repeat(301)],
    ["approved-by", "Claude"],
    ["approved-by", "claude code"],
    ["approved-by", "Copilot"],
    ["approved-by", "the assistant"],
    ["approved-by", "AGENT"],
    // Lunate sigma (U+03F2) and script g (U+0261), by code point so an editor cannot change them
    ["approved-by", "\u03f2laude"],
    ["approved-by", "\u03f2lAUDE"],
    ["approved-by", "\u0261emini"],
    ["approved-by", "\u0261pt"],
    // Lookalikes, widths, run-together names and model names (a speed bump; the named record is the control)
    ["approved-by", "\u0421laude"],
    ["approved-by", "\uff23\uff4c\uff41\uff55\uff44\uff45"],
    ["approved-by", "ClaudeCode"],
    ["approved-by", "GPT4o"],
    ["approved-by", "gpt-5"],
    ["approved-by", "Gemini Pro"],
    ["approved-by", "DeepSeek"],
    ["approved-by", "Qwen3"],
    ["approved-by", "Grok"],
    ["approved-by", "Llama 3"],
    ["approved-by", "Mistral"],
    ["approved-by", "Gemini 2.5"],
    ["approved-by", "claude-3-5-sonnet"],
    ["approved-by", "ϲlaude"],
    ["approved-by", "clɑude"],
    ["approved-by", "Cl\u00e1ude"],
    ["approved-by", "Cla\u0301ude"],
    ["approved-by", "Ꮯlaude"],
    ["approved-by", "\u1d04laude"],
    ["approved-by", "ɡemini"],
    ["approved-by", "C1aude"],
    ["approved-by", "Cl4ude"],
    ["approved-by", "Copil\u0585t"],
    ["approved-by", "\u0261pt"],
  ] as const)("%s %j is refused", (field, value) => {
    expect(checkFreeText(value, field).length).toBeGreaterThan(0);
  });

  test.each([
    "Claude Monet",
    "Claudette Smith",
    "Ada Grokowski",
    "Agnes Agentova",
    "Sam Claude",
    "Sam ClaudeCode",
  ])(
    "the person %j is accepted: a name that merely starts with, or holds, an agent's name",
    (name) => {
      expect(checkFreeText(name, "approved-by")).toEqual([]);
    },
  );

  test("a name and a reason pass", () => {
    expect(checkFreeText("Samantha Cloud", "approved-by")).toEqual([]);
    expect(checkFreeText("Sam Example", "approved-by")).toEqual([]);
    expect(checkFreeText("We want to own the Worker.", "reason")).toEqual([]);
  });

  const record = (front: string, heading = "# Detach from the secretcity dev kit") =>
    `---\n${front}\n---\n\n${heading}\n\nText.\n`;
  const good =
    'type: decision\nstatus: accepted\ndate: 2026-12-03\ndeciders: ["Sam Example"]\ntags: [decision, detach-from-kit]';
  const path = "decisions/0005-detach-from-kit.md";

  test("a valid record passes; each defect is a problem", () => {
    expect(validateDetachRecord(path, record(good))).toEqual([]);
    expect(validateDetachRecord(path, undefined)).not.toEqual([]);
    expect(validateDetachRecord(path, "no front matter")).not.toEqual([]);
    expect(validateDetachRecord(path, record(good.replace("accepted", "proposed")))).not.toEqual(
      [],
    );
    expect(validateDetachRecord(path, record(good.replace('["Sam Example"]', "[]")))).not.toEqual(
      [],
    );
    expect(validateDetachRecord(path, record(good.replace('"Sam Example"', '"   "')))).not.toEqual(
      [],
    );
    expect(validateDetachRecord(path, record(good.replace("Sam Example", "Claude")))).not.toEqual(
      [],
    );
    expect(
      validateDetachRecord(path, record(good.replace("Sam Example", "Name\\u202e"))),
    ).not.toEqual([]);
    expect(validateDetachRecord(path, record(good.replace(", detach-from-kit", "")))).not.toEqual(
      [],
    );
    expect(validateDetachRecord(path, record(good, "# Something else"))).not.toEqual([]);
    expect(validateDetachRecord("decisions/x.md", record(good))).not.toEqual([]);
  });
});
