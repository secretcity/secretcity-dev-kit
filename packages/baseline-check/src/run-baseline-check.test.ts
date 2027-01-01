import { createHash } from "node:crypto";
import { isReleasedRetiredMigration } from "./rules/directory-rules.ts";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runBaselineCheck } from "./run-baseline-check.ts";
import { createFixtureProject, type FixtureKind, type FixtureProject } from "./fixture-project.ts";
import { type StackEvaluation, evaluateStack } from "./worker-config.ts";

let fixture: FixtureProject | undefined;

afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

function freshFixture(kind?: FixtureKind): FixtureProject {
  fixture = createFixtureProject(kind);
  return fixture;
}

function freshServiceFixture(): FixtureProject {
  return freshFixture("passing-service");
}

function findingsFor(project: FixtureProject, ruleId: string) {
  return check(project).findings.filter((f) => f.ruleId === ruleId);
}

const evaluations = new Map<string, StackEvaluation>();

/**
 * The real evaluator, run once per distinct stack. Each test checks a fresh copy of a fixture and
 * most edit some other file, so the copies' stacks are identical, and evaluating one starts a Node
 * process. The stack of a fixture depends only on its own text and its service.yaml (the files
 * beside it that it reads), so those two make the key.
 */
function evaluateOncePerText(stackFile: string): StackEvaluation {
  const folder = stackFile.slice(0, stackFile.lastIndexOf("/"));
  const key = [stackFile.replace(/^.*\//, ""), readFileSync(stackFile, "utf8")];
  try {
    key.push(readFileSync(`${folder}/service.yaml`, "utf8"));
  } catch {
    // A stack without a service.yaml beside it is evaluated as it is.
  }
  const text = key.join("\u0000");
  const known = evaluations.get(text);
  if (known !== undefined) return known;
  const evaluation = evaluateStack(stackFile);
  evaluations.set(text, evaluation);
  return evaluation;
}

function check(project: FixtureProject) {
  return runBaselineCheck({
    appDirectory: project.appDirectory,
    repoRoot: project.root,
    now: new Date("2026-11-08T00:00:00Z"),
    evaluateStack: evaluateOncePerText,
  });
}

function errorIds(project: FixtureProject): string[] {
  return [
    ...new Set(
      check(project)
        .findings.filter((f) => f.severity === "error")
        .map((f) => f.ruleId),
    ),
  ].sort();
}

describe("the passing fixture", () => {
  test("has no errors and reports the runtime rules as manual", () => {
    const report = check(freshFixture());
    expect(report.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(report.summary).toMatchObject({ errors: 0, manual: 0 });
    expect(report.manual.map((item) => item.ruleId)).toEqual([]);
    expect(report.rules.filter((rule) => rule.outcome === "fail")).toEqual([]);
  });

  test("covers every rule in docs/baseline.md", () => {
    const ids = check(freshFixture()).rules.map((rule) => rule.id);
    expect(ids).toEqual(
      [
        "101",
        "102",
        "201",
        "202",
        "205",
        "304",
        "401",
        "402",
        "403",
        "404",
        "405",
        "406",
        "407",
        "501",
        "502",
        "503",
        "504",
        "505",
        "601",
        "602",
        "603",
        "604",
        "701",
        "702",
        "703",
        "704",
        "705",
        "706",
        "707",
        "708",
        "709",
        "710",
        "801",
      ].map((number) => `BL-${number}`),
    );
  });

  test("every finding names a file, a message and a fix", () => {
    const project = freshFixture();
    project.replaceInFile("service.yaml", "schemaVersion: 3", "schemaVersion: 2");
    const [first] = check(project).findings;
    expect(first).toMatchObject({ ruleId: "BL-101", severity: "error" });
    expect(first?.file).toBe("service.yaml");
    expect(first?.line).toBe(1);
    expect(first?.fix.length).toBeGreaterThan(0);
  });
});

describe("identity (BL-101, BL-102)", () => {
  test("BL-101 rejects a service.yaml that is not schema 3", () => {
    const project = freshFixture();
    project.replaceInFile("service.yaml", "schemaVersion: 3", "schemaVersion: 2");
    expect(errorIds(project)).toContain("BL-101");
  });

  test("BL-102 rejects a bad app id and a duplicate across the repo", () => {
    const project = freshFixture();
    project.writeFile("apps/other/service.yaml", "schemaVersion: 3\nid: other\napp: demo\n");
    expect(errorIds(project)).toContain("BL-102");
    project.removeFile("apps/other/service.yaml");
    project.replaceInFile("service.yaml", "app: demo", "app: Demo_App");
    expect(errorIds(project)).toContain("BL-102");
  });

  test("BL-102 ignores copies of the repo in agent worktrees under .claude", () => {
    const project = freshFixture();
    project.writeFile(
      ".claude/worktrees/agent-1/apps/demo/service.yaml",
      "schemaVersion: 3\nid: demo\napp: demo\n",
    );
    expect(errorIds(project)).not.toContain("BL-102");
  });
});

describe("people and profiles (BL-201, BL-202)", () => {
  test("BL-201 rejects a missing or edited baseline migration", () => {
    const project = freshFixture();
    project.removeFile("migrations/9003_baseline_assistant_panel.sql");
    expect(errorIds(project)).toContain("BL-201");
    project.writeFile("migrations/9003_baseline_assistant_panel.sql", "-- tampered\n");
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-201")
      .map((f) => f.message);
    expect(messages).toEqual([
      "Baseline migration 9003_baseline_assistant_panel.sql differs from @secretcity/app-worker.",
    ]);
  });

  test("BL-202 allows a retired 1.0 migration only with its released bytes", () => {
    const name = "9001_baseline_app_user_profiles.sql";
    const released = "CREATE TABLE kept (id TEXT);\n";
    const hashes = { [name]: createHash("sha256").update(released, "utf8").digest("hex") };
    expect(isReleasedRetiredMigration(name, released, hashes)).toBe(true);
    expect(isReleasedRetiredMigration(name, "DROP TABLE users;\n", hashes)).toBe(false);
    expect(isReleasedRetiredMigration(name, undefined, hashes)).toBe(false);
    expect(isReleasedRetiredMigration("9100_other.sql", released, hashes)).toBe(false);

    const project = freshFixture();
    project.writeFile(`migrations/${name}`, "DROP TABLE users;\n");
    expect(errorIds(project)).toContain("BL-202");
  });

  test("BL-202 rejects duplicate numbers and app files in the reserved range", () => {
    const project = freshFixture();
    project.writeFile("migrations/0005_notes.sql", "CREATE TABLE notes (id TEXT);\n");
    project.writeFile("migrations/0005_more_notes.sql", "CREATE TABLE more (id TEXT);\n");
    project.writeFile("migrations/9100_app_table.sql", "CREATE TABLE app (id TEXT);\n");
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-202")
      .map((f) => f.message);
    expect(messages).toEqual([
      "Migration number 0005 is shared with 0005_more_notes.sql.",
      "App migration 9100_app_table.sql uses the reserved 9000+ range.",
    ]);
  });

  test("BL-202 accepts shared numbers only when every file is listed as applied before the baseline", () => {
    const project = freshFixture();
    project.writeFile("migrations/0005_notes.sql", "CREATE TABLE notes (id TEXT);\n");
    project.writeFile("migrations/0005_more_notes.sql", "CREATE TABLE more (id TEXT);\n");
    project.replaceInFile(
      "service.yaml",
      "schemaVersion: 3",
      "schemaVersion: 3\nmigrations:\n  appliedBeforeBaseline: [0005_notes.sql]",
    );
    expect(errorIds(project)).toContain("BL-202");
    project.replaceInFile(
      "service.yaml",
      "appliedBeforeBaseline: [0005_notes.sql]",
      "appliedBeforeBaseline: [0005_notes.sql, 0005_more_notes.sql]",
    );
    expect(errorIds(project)).not.toContain("BL-202");
  });

  test("an app migration below 9000 passes", () => {
    const project = freshFixture();
    project.writeFile("migrations/0005_notes.sql", "CREATE TABLE notes (id TEXT);\n");
    expect(errorIds(project)).toEqual([]);
  });
});

describe("assistant panel (BL-304)", () => {
  const withDockOrigin = (project: FixtureProject, origin: string) => {
    project.replaceInFile("service.yaml", /$/, `frame:\n  dockOrigin: ${origin}\n  atlasUrl: ""\n`);
  };
  const claim08 = (project: FixtureProject) =>
    project.replaceInFile("service.yaml", "version: 0.5.0", "version: 0.8.0");

  test("BL-304 passes with no origin configured: the dock is not connected and frames nothing", () => {
    expect(findingsFor(freshFixture(), "BL-304")).toEqual([]);
  });

  test("BL-304 holds the dock to the one origin in service.yaml", () => {
    const project = freshFixture();
    claim08(project);
    withDockOrigin(project, "https://os.example.test");
    expect(findingsFor(project, "BL-304").map((f) => f.message)).toEqual([
      'src/frame-settings.ts gives the dock "" but service.yaml frame.dockOrigin is "https://os.example.test".',
    ]);
    project.replaceInFile(
      "apps/web/src/frame-settings.ts",
      'dockOrigin: ""',
      'dockOrigin: "https://os.example.test"',
    );
    expect(findingsFor(project, "BL-304")).toEqual([]);
    // Another origin in the app, even a close one, is not the setting.
    project.replaceInFile(
      "apps/web/src/frame-settings.ts",
      'dockOrigin: "https://os.example.test"',
      'dockOrigin: "https://os.example.test.evil.test"',
    );
    expect(errorIds(project)).toContain("BL-304");
  });

  test("BL-304 reads the assistant panel's origin from frame.assistant.origin", () => {
    const project = freshFixture();
    claim08(project);
    project.replaceInFile(
      "service.yaml",
      /$/,
      'frame:\n  assistant:\n    origin: https://assistant.example.test\n    enabled: false\n  atlasUrl: ""\n',
    );
    expect(findingsFor(project, "BL-304").map((f) => f.message)).toEqual([
      'src/frame-settings.ts gives the dock "" but service.yaml frame.assistant.origin is "https://assistant.example.test".',
    ]);
    project.replaceInFile(
      "apps/web/src/frame-settings.ts",
      'dockOrigin: ""',
      'dockOrigin: "https://assistant.example.test"',
    );
    expect(findingsFor(project, "BL-304")).toEqual([]);
    // The policy is held to the same origin.
    expect(findingsFor(project, "BL-505").map((f) => f.message)).toEqual([
      'CSP has no frame-src for the dock origin "https://assistant.example.test".',
    ]);
  });

  test("BL-304 needs the frame settings and the app's own id in them", () => {
    const project = freshFixture();
    claim08(project);
    project.replaceInFile("apps/web/src/frame-settings.ts", 'appId: "demo"', 'appId: "other"');
    expect(findingsFor(project, "BL-304").map((f) => f.message)).toEqual([
      'src/frame-settings.ts names the app "other" but service.yaml app is "demo".',
    ]);
    project.removeFile("apps/web/src/frame-settings.ts");
    expect(findingsFor(project, "BL-304").map((f) => f.message)).toEqual([
      "No src/frame-settings.ts gives the frame its settings.",
    ]);
  });

  test("BL-304 accepts one origin only: no path, no wildcard, no plain http", () => {
    for (const origin of [
      "https://os.example.test/chat",
      "https://os.example.test/",
      '"https://*.example.test"',
      "http://os.example.test",
      '"*"',
      "os.example.test",
    ]) {
      const project = freshFixture();
      claim08(project);
      withDockOrigin(project, origin);
      const messages = findingsFor(project, "BL-304").map((f) => f.message);
      expect(
        messages.some((message) => message.includes("is not one origin")),
        origin,
      ).toBe(true);
      project.dispose();
    }
    fixture = undefined;
  });

  test("BL-304 rejects a frame from any other origin and code loaded cross-origin", () => {
    const project = freshFixture();
    claim08(project);
    project.writeFile(
      "apps/web/src/extra-frame.tsx",
      'export const frame = <iframe src="https://chat.other.example/embed" title="chat" />;\n',
    );
    project.writeFile(
      "apps/web/src/dock-loader.ts",
      'export const url = "x"; const s = `<script src="https://cdn.example/dock.js">`;\n',
    );
    expect(findingsFor(project, "BL-304").map((f) => `${f.severity}: ${f.message}`)).toEqual([
      "error: Loads dock code from another origin.",
      'error: Frames "https://chat.other.example", which is not the origin in service.yaml frame.dockOrigin.',
    ]);
  });
});

describe("look and feel (BL-401 to BL-406)", () => {
  test("BL-401 needs the design-system imports and rejects an app @theme", () => {
    const project = freshFixture();
    project.replaceInFile("apps/web/src/style.css", '@import "@secretcity/ui/tokens.css";\n', "");
    project.writeFile("apps/web/src/theme.css", "@theme { --color-brand: red; }\n");
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-401")
      .map((f) => f.message);
    expect(messages).toContain("The app stylesheet does not import @secretcity/ui/tokens.css.");
    expect(messages).toContain(
      "Defines a Tailwind @theme in the app; tokens belong to @secretcity/ui.",
    );
  });

  test("BL-402 rejects hex, rgb and hsl literals in CSS and strings", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/colours.css",
      ".a { color: #eb0a00; background: rgb(0 0 0); border-color: hsl(0 0% 0%); }\n",
    );
    project.writeFile(
      "apps/web/src/colours.tsx",
      'export const style = { color: "#ff0000" };\nclass Foo { #abc = 1; }\n',
    );
    const found = check(project).findings.filter((f) => f.ruleId === "BL-402");
    expect(found.map((f) => `${f.file}:${f.line}`)).toEqual([
      "apps/web/src/colours.css:1",
      "apps/web/src/colours.css:1",
      "apps/web/src/colours.css:1",
      "apps/web/src/colours.tsx:1",
    ]);
  });

  test("BL-402 ignores literals in comments and generated files", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/note.css",
      "/* was #eb0a00 */\n.a { color: var(--red-text); }\n",
    );
    project.writeFile(
      "apps/web/src/brand.ts",
      '// Generated by a tool. Do not edit.\nexport const tile = "#eb0a00";\n',
    );
    expect(errorIds(project)).toEqual([]);
  });

  test("BL-403 needs data-theme, data-mode and the shared frame", () => {
    const project = freshFixture();
    project.replaceInFile("apps/web/index.html", ' data-theme="secretcity"', "");
    project.replaceInFile(
      "apps/web/src/main.tsx",
      "document.documentElement.dataset.mode",
      "const unused",
    );
    project.replaceInFile(
      "apps/web/src/main.tsx",
      'import { AppFrame } from "@secretcity/ui";',
      'import { AppFrame } from "./frame.tsx";',
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-403")
      .map((f) => `${f.severity}: ${f.message}`);
    expect(messages).toEqual([
      'error: <html> does not set data-theme="secretcity".',
      "error: Nothing sets data-mode on the root element.",
      "error: The app does not import AppFrame from @secretcity/ui.",
    ]);
  });

  test("BL-403 only warns about a local frame while @secretcity/ui has none", () => {
    const project = freshFixture();
    project.writeFile("packages/ui/src/index.ts", "export {};\n");
    project.replaceInFile(
      "apps/web/src/main.tsx",
      'import { AppFrame } from "@secretcity/ui";',
      'import { AppFrame } from "./frame.tsx";',
    );
    const frame = check(project).findings.find((f) => f.ruleId === "BL-403");
    expect(frame?.severity).toBe("warn");
  });

  test("BL-403 does not accept the shell the frame replaced", () => {
    const project = freshFixture();
    project.replaceInFile("apps/web/src/main.tsx", /AppFrame/g, "AppShell");
    const messages = findingsFor(project, "BL-403").map((f) => `${f.severity}: ${f.message}`);
    expect(messages).toEqual(["error: The app does not import AppFrame from @secretcity/ui."]);
    expect(findingsFor(project, "BL-403")[0]?.fix).toContain("AppShell is replaced by AppFrame");
  });

  test("BL-404 rejects other icon libraries", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/icons.tsx",
      'import { Home } from "lucide-react";\nexport const icon = Home;\n',
    );
    expect(errorIds(project)).toContain("BL-404");
  });

  test("BL-405 rejects !important and .kumo-* selectors", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/override.css",
      ".kumo-button { color: var(--ink) !important; }\n",
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-405")
      .map((f) => f.message);
    expect(messages).toEqual(["Uses !important.", "Selects Kumo's internal class .kumo-button."]);
  });

  test("BL-405 warns, never errors, on Kumo colour utilities and corners beyond the scale", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/card.tsx",
      [
        'export const a = <div className="bg-kumo-base text-kumo-subtle border-kumo-line" />;',
        'export const b = <div className="hover:bg-kumo-tint rounded-lg" />;',
        'export const c = <span className="rounded-full rounded-t-xl rounded-sm rounded-md" />;',
        'export const d = <div className="bg-surface text-ink-muted border-line rounded-none" />;',
        "",
      ].join("\n"),
    );
    const found = findingsFor(project, "BL-405");
    expect(found.every((f) => f.severity === "warn")).toBe(true);
    expect(found.map((f) => f.message)).toEqual([
      "Uses the Kumo colour utility bg-kumo-base.",
      "Uses the Kumo colour utility text-kumo-subtle.",
      "Uses the Kumo colour utility border-kumo-line.",
      "Uses the Kumo colour utility hover:bg-kumo-tint.",
      "Uses rounded-lg, a corner beyond the radius scale.",
      "Uses rounded-full, a corner beyond the radius scale.",
      "Uses rounded-t-xl, a corner beyond the radius scale.",
    ]);
    expect(check(project).rules.find((rule) => rule.id === "BL-405")?.outcome).toBe("pass");
  });

  test("BL-405 exempts a badge from the rounded-shape warning: the pill is a badge's shape", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/pills.tsx",
      [
        'import { Badge } from "@cloudflare/kumo/components/badge";',
        'export const a = <Badge className="rounded-full px-3">Live</Badge>;',
        "export const b = (",
        "  <HealthBadge",
        '    className="rounded-full"',
        "    health={health}",
        "  />",
        ");",
        'export const c = <span className="rounded-full size-2" />;',
        'export const d = <div className="rounded-full"><Badge>in a pill-shaped box</Badge></div>;',
        "",
      ].join("\n"),
    );
    const found = findingsFor(project, "BL-405");
    expect(found.map((f) => `${f.line}: ${f.message}`)).toEqual([
      "1: Imports Kumo's Badge directly: an app does not choose a badge's colour by hand.",
      "9: Uses rounded-full, a corner beyond the radius scale.",
      "10: Uses rounded-full, a corner beyond the radius scale.",
    ]);
    expect(found[1]?.fix).toContain("Only a badge is a pill");
  });

  test("BL-405 does not take a home-made component for a badge because its name ends in Badge", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/status-badge.tsx",
      'export const a = <StatusBadge className="rounded-full bg-ink">v4</StatusBadge>;\n',
    );
    expect(findingsFor(project, "BL-405").map((f) => f.message)).toEqual([
      "Uses rounded-full, a corner beyond the radius scale.",
    ]);
  });

  test("BL-405 reports Kumo's Badge and the removed .tag-chip: errors at 0.8.0, warnings below", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/chips.tsx",
      [
        'import { Badge } from "@cloudflare/kumo";',
        'export const a = <Badge variant="neutral">v4</Badge>;',
        'export const b = <span className="tag-chip">Grocery</span>;',
        'export const c = "a tag-chips-like word, and stag-chip, are not the class";',
        "",
      ].join("\n"),
    );
    project.writeFile("apps/web/src/chips.css", ".blog-row .tag-chip { color: var(--ink); }\n");
    const below = findingsFor(project, "BL-405");
    expect(below.map((f) => `${f.severity} ${f.file.split("/").at(-1)}:${f.line}`)).toEqual([
      "warn chips.css:1",
      "warn chips.tsx:1",
      "warn chips.tsx:3",
    ]);
    project.replaceInFile("service.yaml", "version: 0.5.0", "version: 0.8.0");
    expect(findingsFor(project, "BL-405").every((f) => f.severity === "error")).toBe(true);
    // The wrappers themselves are fine.
    project.writeFile(
      "apps/web/src/chips.tsx",
      'import { KindBadge } from "@secretcity/ui";\nexport const a = <KindBadge>Grocery</KindBadge>;\n',
    );
    project.removeFile("apps/web/src/chips.css");
    expect(findingsFor(project, "BL-405")).toEqual([]);
  });

  test("BL-406 accepts an extension file of references and rejects raw token values", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/finance-extension.css",
      ":root { --data-gain: var(--ink); --data-loss: 12px; }\n",
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-406")
      .map((f) => f.message);
    expect(messages).toEqual(["Extension token --data-loss is not defined from a baseline token."]);
  });
});

describe("routing (BL-407)", () => {
  function warnings(project: FixtureProject) {
    return findingsFor(project, "BL-407").map((f) => `${f.severity}: ${f.message}`);
  }

  test("passes an app with the router dependency, the plugin and a created router", () => {
    expect(findingsFor(freshFixture(), "BL-407")).toEqual([]);
  });

  test("warns, never errors, while the rule is new in 0.5.0", () => {
    const project = freshFixture();
    project.replaceInFile("apps/web/package.json", /"dependencies": \{[^}]*\},\n/, "");
    const found = findingsFor(project, "BL-407");
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((f) => f.severity === "warn")).toBe(true);
    expect(check(project).rules.find((rule) => rule.id === "BL-407")?.outcome).toBe("pass");
  });

  test("warns about a missing dependency and a missing Vite plugin", () => {
    const project = freshFixture();
    project.replaceInFile("apps/web/package.json", /"dependencies": \{[^}]*\},\n/, "");
    project.removeFile("apps/web/vite.config.ts");
    expect(warnings(project)).toEqual([
      "warn: @tanstack/react-router is not a dependency of the app.",
      "warn: The Vite config does not load the TanStack Router plugin.",
    ]);
  });

  test("warns when nothing creates the router", () => {
    const project = freshFixture();
    project.removeFile("apps/web/src/router.tsx");
    expect(warnings(project)).toEqual([
      "warn: The dependency is declared but no source calls createRouter.",
    ]);
  });

  test("warns about a hand-rolled pathname switch, and ignores one in a comment", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/shell.tsx",
      "// window.location.pathname used to pick the page here\nexport const path = window.location.pathname;\n",
    );
    const found = findingsFor(project, "BL-407");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: "warn", file: "apps/web/src/shell.tsx", line: 2 });
    project.writeFile(
      "apps/web/src/shell.tsx",
      'window.addEventListener("popstate", () => undefined);\n',
    );
    expect(findingsFor(project, "BL-407")).toHaveLength(1);
  });

  test("accepts the router's own location state", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/src/layout.tsx",
      "export const select = (state: { location: { pathname: string } }) => state.location.pathname;\n",
    );
    expect(findingsFor(project, "BL-407")).toEqual([]);
  });

  test("does not apply to a headless service", () => {
    expect(findingsFor(freshServiceFixture(), "BL-407")).toEqual([]);
  });
});

describe("roles from APP_ROLES (BL-205)", () => {
  const appRoles = (value: unknown) =>
    `APP_ROLES: ${JSON.stringify(typeof value === "string" ? value : JSON.stringify(value))},`;
  function withAppRoles(project: FixtureProject, value: unknown) {
    project.replaceInFile("alchemy.run.ts", /APP_ROLES: JSON\.stringify\(.*\),/, appRoles(value));
    return project;
  }

  test("the passing fixture declares a valid policy and calls authorizeAppRole", () => {
    expect(findingsFor(freshFixture(), "BL-205")).toEqual([]);
  });

  test.each([
    ["is missing or empty", ""],
    ["is not JSON", "{admins"],
    ["has a malformed adminGroups list", { adminGroups: ["*"] }],
    ["has a malformed adminEmails list", { adminEmails: ["owner"] }],
    [
      "lists an address as both admin and member",
      { adminEmails: ["a@example.com"], memberEmails: ["A@example.com"] },
    ],
    [
      "lists a group as both admin and member",
      { adminGroups: ["admins"], memberGroups: ["admins"] },
    ],
  ])("APP_ROLES that %s is reported in production and the Preview", (problem, value) => {
    const messages = findingsFor(withAppRoles(freshFixture(), value), "BL-205").map(
      (f) => f.message,
    );
    expect(messages).toEqual([`vars.APP_ROLES ${problem}.`, `previews.vars.APP_ROLES ${problem}.`]);
  });

  test("an address padded with a no-break space or a newline is malformed", () => {
    for (const address of ["\u00a0a@example.com", "a@example.com\n"]) {
      const messages = findingsFor(
        withAppRoles(freshFixture(), { adminEmails: [address] }),
        "BL-205",
      ).map((f) => f.message);
      expect(messages.some((message) => message.includes("malformed adminEmails"))).toBe(true);
    }
  });

  test("a Worker that never calls authorizeAppRole is reported", () => {
    const project = freshFixture();
    project.replaceInFile("apps/web/worker/entry.ts", /authorizeAppRole\(/g, "decideRole(");
    expect(findingsFor(project, "BL-205").map((f) => f.message)).toEqual([
      "No Worker code calls authorizeAppRole, so the app does not check roles.",
    ]);
  });

  test("APP_ROLES that differs from service.yaml access is reported in both modes", () => {
    const project = withAppRoles(freshFixture(), {
      adminGroups: ["admins"],
      memberGroups: ["members"],
      memberEmails: ["extra@example.com"],
    });
    expect(findingsFor(project, "BL-205").map((f) => f.message)).toEqual([
      "vars.APP_ROLES differs from service.yaml access in memberEmails, so Access and the app would admit different people.",
      "previews.vars.APP_ROLES differs from service.yaml access in memberEmails, so Access and the app would admit different people.",
    ]);
  });

  test("a policy with no admin address or group is a warning in production only", () => {
    const project = withAppRoles(freshFixture(), { memberGroups: ["members"] });
    project.replaceInFile("service.yaml", "adminGroups: [admins]", "adminGroups: []");
    expect(findingsFor(project, "BL-205").map((f) => [f.severity, f.message])).toEqual([
      ["warn", "APP_ROLES names no admin address or group: nobody can administer the app yet."],
    ]);
  });

  test("an address-only policy passes", () => {
    const project = withAppRoles(freshFixture(), { adminEmails: ["owner@example.com"] });
    project.replaceInFile(
      "service.yaml",
      "adminEmails: []\n  memberEmails: []\n  adminGroups: [admins]\n  memberGroups: [members]",
      "adminEmails: [Owner@example.com]\n  memberEmails: []\n  adminGroups: []\n  memberGroups: []",
    );
    expect(findingsFor(project, "BL-205")).toEqual([]);
  });

  test("invitations and a first-user admin bootstrap are reported", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/worker/legacy-directory.ts",
      [
        'export const invite = "INSERT INTO app_user_invites (deployment_key, email) VALUES (?, ?)";',
        "export const bootstrap = \"INSERT OR IGNORE INTO app_users (deployment_key, role) SELECT ?, 'admin' WHERE NOT EXISTS (SELECT 1 FROM app_users WHERE role = 'admin')\";",
        "",
      ].join("\n"),
    );
    expect(findingsFor(project, "BL-205").map((f) => [f.message, f.line])).toEqual([
      ["Writes an app_user_invites row: invitations no longer grant access or a role.", 1],
      ["Bootstraps the first person to sign in as an admin.", 2],
    ]);
  });

  test("is a warning below baseline 0.6.0 and an error from 0.6.0", () => {
    const below = withAppRoles(freshFixture(), "");
    expect(findingsFor(below, "BL-205").map((f) => f.severity)).toEqual(["warn", "warn"]);
    const claims = withAppRoles(freshFixture(), "");
    claims.replaceInFile("service.yaml", "version: 0.5.0", "version: 0.6.0");
    expect(findingsFor(claims, "BL-205").map((f) => f.severity)).toEqual(["error", "error"]);
  });

  test("does not apply to a headless service", () => {
    expect(findingsFor(freshServiceFixture(), "BL-205")).toEqual([]);
  });
});

describe("Worker conventions (BL-501 to BL-505)", () => {
  test("BL-501 requires authenticateAccessRequest and rejects local token verification", () => {
    const project = freshFixture();
    project.writeFile(
      "apps/web/worker/entry.ts",
      'import { jwtVerify } from "jose";\nexport default { fetch: async () => { await jwtVerify("a", {} as never); return new Response("ok"); } };\n',
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-501")
      .map((f) => f.message);
    expect(messages).toEqual([
      "No Worker code calls authenticateAccessRequest.",
      "Verifies Access tokens itself with jwtVerify.",
    ]);
  });

  test("BL-501 rejects a hard-coded local identity", () => {
    const project = freshFixture();
    project.replaceInFile("apps/web/worker/entry.ts", "import.meta.env.DEV", "true");
    expect(errorIds(project)).toContain("BL-501");
  });

  test("BL-502 requires ACCESS_TEAM_DOMAIN to be service.yaml access.teamDomain in both modes", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      /ACCESS_TEAM_DOMAIN: "[^"]*"/g,
      'ACCESS_TEAM_DOMAIN: "https://other-team.cloudflareaccess.com"',
    );
    const found = findingsFor(project, "BL-502");
    expect(found.map((f) => f.severity)).toEqual(["error", "error"]);
  });

  test("BL-502 accepts only a closed Preview when the production team is configured", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "ACCESS_TEAM_DOMAIN: ",
      'ACCESS_TEAM_DOMAIN: preview ? "" : ',
    );
    expect(findingsFor(project, "BL-502")).toEqual([]);
    project.replaceInFile(
      "alchemy.run.ts",
      'let accessAudience = "";',
      'let accessAudience = "set";',
    );
    expect(findingsFor(project, "BL-502").map((f) => f.severity)).toEqual(["error"]);
  });

  test.each([
    ["passing-web", 503],
    ["passing-service", 401],
  ] as const)(
    "BL-502 warns with the %s template's response when sign-in is unset",
    (kind, status) => {
      const project = freshFixture(kind);
      project.replaceInFile(
        "alchemy.run.ts",
        /ACCESS_TEAM_DOMAIN: "[^"]*"/g,
        'ACCESS_TEAM_DOMAIN: ""',
      );
      project.replaceInFile(
        "service.yaml",
        "teamDomain: https://demo-team.cloudflareaccess.com",
        'teamDomain: ""',
      );
      const warnings = findingsFor(project, "BL-502");
      expect(warnings.map((f) => f.severity)).toEqual(["warn", "warn"]);
      for (const warning of warnings) expect(warning.message).toContain(String(status));
    },
  );

  test("BL-502 fails a team domain that is not a Zero Trust team, even when both places agree", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      /ACCESS_TEAM_DOMAIN: "[^"]*"/g,
      'ACCESS_TEAM_DOMAIN: "https://login.example.com"',
    );
    project.replaceInFile(
      "service.yaml",
      "teamDomain: https://demo-team.cloudflareaccess.com",
      "teamDomain: https://login.example.com",
    );
    expect(findingsFor(project, "BL-502").map((f) => f.severity)).toEqual(["error", "error"]);
  });

  test("BL-503 requires observability and a compatibility date within 12 months", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "observability: { enabled: true, traces: { enabled: true } }",
      "observability: { enabled: false }",
    );
    project.replaceInFile("alchemy.run.ts", "2026-10-01", "2025-01-01");
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-503")
      .map((f) => f.message);
    expect(messages).toEqual([
      "observability.enabled is not true.",
      "compatibility_date 2025-01-01 is more than 12 months old.",
    ]);
  });

  test("BL-504 requires the standard scripts and no deploy in workflows", () => {
    const project = freshFixture();
    project.replaceInFile("package.json", '"typecheck": "vp run worker:typecheck",', "");
    // Written whole, so the test holds in an app whose forge has no GitHub workflow.
    project.writeFile(
      ".github/workflows/ci.yml",
      "jobs:\n  ready:\n    steps:\n      - run: pnpm exec alchemy deploy --stage prod\n",
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-504")
      .map((f) => f.message);
    expect(messages).toEqual([
      'Script "typecheck" is missing.',
      'A workflow runs "alchemy deploy".',
    ]);
  });

  test("BL-504 holds a GitLab pipeline to the same rule: no deploy in CI", () => {
    const project = freshFixture();
    project.writeFile(
      ".gitlab-ci.yml",
      "verify:\n  script:\n    - pnpm exec vp run infra:deploy\n",
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-504")
      .map((f) => f.message);
    expect(messages).toEqual(['A workflow runs "infra:deploy".']);
  });

  test("BL-504 ignores a comment that names the guarded commands", () => {
    const project = freshFixture();
    project.writeFile(
      ".github/workflows/ci.yml",
      "# A person plans it with `vp run infra:plan` and applies it with `vp run infra:apply <code>`;\njobs:\n  ready:\n    steps:\n      - run: vp run ready\n",
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-504")
      .map((f) => f.message);
    expect(messages).toEqual([]);
  });

  test("BL-504 still fails a run step after such a comment, on the right line", () => {
    const project = freshFixture();
    project.writeFile(
      ".github/workflows/ci.yml",
      "# A person applies it with `vp run infra:apply <code>`;\njobs:\n  ready:\n    steps:\n      - run: vp run infra:apply ABCD-1234-EFGH\n",
    );
    const found = check(project).findings.filter((f) => f.ruleId === "BL-504");
    expect(found.map((f) => f.message)).toEqual(['A workflow runs "infra:apply".']);
    expect(found[0]?.line).toBe(5);
  });

  test("BL-504 reports a backslash-continued command on its own line, not an earlier step with the same first word", () => {
    const project = freshFixture();
    project.writeFile(
      ".github/workflows/ci.yml",
      "jobs:\n  ready:\n    steps:\n      - run: wrangler --version\n      - run: |\n          npx wrangler \\\n            deploy\n",
    );
    const found = check(project).findings.filter((f) => f.ruleId === "BL-504");
    expect(found.map((f) => [f.message, f.line])).toEqual([
      ['A workflow runs "wrangler deploy".', 6],
    ]);
  });

  test("BL-505 requires a same-origin CSP", () => {
    const project = freshFixture();
    project.replaceInFile(
      "apps/web/public/_headers",
      "script-src 'self'",
      "script-src 'self' https://cdn.example 'unsafe-inline'",
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-505")
      .map((f) => f.message);
    expect(messages).toEqual([
      `CSP script-src is "'self' https://cdn.example 'unsafe-inline'", expected 'self' only.`,
    ]);
    project.removeFile("apps/web/public/_headers");
    expect(errorIds(project)).toContain("BL-505");
  });

  const setFrameSource = (project: FixtureProject, sources: string) =>
    project.replaceInFile(
      "apps/web/public/_headers",
      "connect-src 'self';",
      `connect-src 'self'; frame-src ${sources};`,
    );
  const configureDock = (project: FixtureProject, origin: string) => {
    project.replaceInFile("service.yaml", "version: 0.5.0", "version: 0.8.0");
    project.replaceInFile("service.yaml", /$/, `frame:\n  dockOrigin: ${origin}\n  atlasUrl: ""\n`);
    project.replaceInFile(
      "apps/web/src/frame-settings.ts",
      'dockOrigin: ""',
      `dockOrigin: "${origin}"`,
    );
  };

  test("BL-505 leaves the policy unchanged while no dock origin is configured", () => {
    const project = freshFixture();
    expect(findingsFor(project, "BL-505")).toEqual([]);
    // A frame of the app's own pages is not wider than the baseline.
    setFrameSource(project, "'self'");
    expect(findingsFor(project, "BL-505")).toEqual([]);
  });

  test("BL-505 rejects a frame source when no dock origin is configured", () => {
    const project = freshFixture();
    project.replaceInFile("service.yaml", "version: 0.5.0", "version: 0.8.0");
    setFrameSource(project, "https://os.example.test");
    expect(findingsFor(project, "BL-505").map((f) => `${f.severity}: ${f.message}`)).toEqual([
      `error: CSP frame-src is "https://os.example.test" but service.yaml frame.dockOrigin is empty.`,
    ]);
  });

  test("BL-505 needs frame-src for exactly the configured dock origin", () => {
    const project = freshFixture();
    configureDock(project, "https://os.example.test");
    expect(findingsFor(project, "BL-505").map((f) => f.message)).toEqual([
      'CSP has no frame-src for the dock origin "https://os.example.test".',
    ]);
    setFrameSource(project, "https://os.example.test");
    expect(findingsFor(project, "BL-505")).toEqual([]);
    expect(findingsFor(project, "BL-304")).toEqual([]);
  });

  test("BL-505 accepts the app's own frames beside the dock origin, and nothing wider", () => {
    const allowed = freshFixture();
    configureDock(allowed, "https://os.example.test");
    setFrameSource(allowed, "'self' https://os.example.test");
    expect(findingsFor(allowed, "BL-505")).toEqual([]);
    for (const sources of [
      "https://os.example.test https://other.example",
      "https://*.example.test",
      "https:",
      "*",
      "https://os.example.test.evil.test",
      "https://os.example.test/",
      "http://os.example.test",
    ]) {
      const project = createFixtureProject();
      configureDock(project, "https://os.example.test");
      setFrameSource(project, sources);
      const found = findingsFor(project, "BL-505");
      expect(found.length, sources).toBeGreaterThan(0);
      expect(
        found.every((f) => f.severity === "error"),
        sources,
      ).toBe(true);
      expect(found[0]?.message, sources).toBe(
        `CSP frame-src is "${sources}", expected exactly "https://os.example.test".`,
      );
      project.dispose();
    }
  });

  test("BL-505 reads the policy as a browser does: case, first directive, fallbacks", () => {
    const cases: readonly (readonly [string, string, string])[] = [
      [
        "connect-src 'self';",
        "connect-src 'self'; FRAME-SRC https://a.example;",
        `CSP frame-src is "https://a.example" but service.yaml frame.dockOrigin is empty.`,
      ],
      [
        "connect-src 'self';",
        "connect-src 'self'; child-src https://a.example;",
        `CSP child-src is "https://a.example" and there is no frame-src, so frames fall back to it but service.yaml frame.dockOrigin is empty.`,
      ],
      [
        "default-src 'self';",
        "default-src 'self' https://a.example;",
        `CSP default-src is "'self' https://a.example" and there is no frame-src, so frames fall back to it but service.yaml frame.dockOrigin is empty.`,
      ],
      [
        "default-src 'self';",
        "frame-src https://a.example; default-src 'self'; frame-src 'none';",
        `CSP frame-src is "https://a.example" but service.yaml frame.dockOrigin is empty.`,
      ],
      [
        "default-src 'self'; ",
        "",
        "CSP has no frame-src, child-src or default-src, so it frames any origin.",
      ],
    ];
    for (const [from, to, message] of cases) {
      const project = createFixtureProject();
      project.replaceInFile("apps/web/public/_headers", from, to);
      const found = findingsFor(project, "BL-505");
      // An error at every baseline claim: this fixture claims 0.5.0.
      expect(
        found.map((f) => `${f.severity}: ${f.message}`),
        to,
      ).toEqual([`error: ${message}`]);
      project.dispose();
    }
    // A later duplicate cannot widen the policy either: the first frame-src is the one enforced.
    const narrow = freshFixture();
    narrow.replaceInFile(
      "apps/web/public/_headers",
      "connect-src 'self';",
      "connect-src 'self'; frame-src 'none'; FRAME-SRC *;",
    );
    expect(findingsFor(narrow, "BL-505")).toEqual([]);
  });

  test("BL-505 reads every policy line, and a rule that detaches the policy must set one", () => {
    const project = freshFixture();
    project.replaceInFile(
      "apps/web/public/_headers",
      /$/,
      "\n/embed/*\n  ! Content-Security-Policy\n",
    );
    expect(
      findingsFor(project, "BL-505").map((f) => `${f.severity} ${f.line}: ${f.message}`),
    ).toEqual([
      "error 5: The rule for /embed/* removes the Content-Security-Policy and sets none.",
    ]);
    // A replacement policy is read like any other: its own frames, and who may frame it.
    project.replaceInFile(
      "apps/web/public/_headers",
      /$/,
      "  content-security-policy: default-src 'self'; frame-ancestors 'self'\n",
    );
    expect(findingsFor(project, "BL-505")).toEqual([]);
    project.replaceInFile("apps/web/public/_headers", "frame-ancestors 'self'\n", "frame-src *\n");
    expect(findingsFor(project, "BL-505").map((f) => `${f.line}: ${f.message}`)).toEqual([
      `6: CSP for /embed/* frame-src is "*" but service.yaml frame.dockOrigin is empty.`,
      "6: CSP for /embed/* has no frame-ancestors, so any site can frame the app.",
    ]);
  });

  test("BL-505 requires frame-ancestors, exact: an error at every claim", () => {
    const project = freshFixture();
    project.replaceInFile("apps/web/public/_headers", "; frame-ancestors 'none'", "");
    expect(findingsFor(project, "BL-505").map((f) => `${f.severity}: ${f.message}`)).toEqual([
      "error: CSP has no frame-ancestors, so any site can frame the app.",
    ]);
    for (const [ancestors, passes] of [
      ["'self'", true],
      ["https://finance.example.test", true],
      ["'self' https://finance.example.test:8443", true],
      ["*", false],
      ["https:", false],
      ["https://*.example.test", false],
      ["http://finance.example.test", false],
      ["'none' *", false],
    ] as const) {
      const next = createFixtureProject();
      next.replaceInFile(
        "apps/web/public/_headers",
        "object-src 'none'; frame-ancestors 'none'",
        `object-src 'none'; FRAME-ANCESTORS ${ancestors}`,
      );
      expect(findingsFor(next, "BL-505").length === 0, ancestors).toBe(passes);
      next.dispose();
    }
  });

  test("BL-304 and BL-505 refuse a local or plain-http dock origin", () => {
    for (const origin of ["http://localhost:8787", "http://127.0.0.1:8787", "https://localhost"]) {
      const project = createFixtureProject();
      project.replaceInFile(
        "service.yaml",
        /$/,
        `frame:\n  dockOrigin: ${origin}\n  atlasUrl: ""\n`,
      );
      const found = findingsFor(project, "BL-304").filter((f) =>
        f.message.includes("is not one origin"),
      );
      expect(
        found.map((f) => f.severity),
        origin,
      ).toEqual(["error"]);
      project.dispose();
    }
  });

  test("BL-304 cross-checks the asset register address and refuses anything but FRAME_SETTINGS", () => {
    const project = freshFixture();
    project.replaceInFile(
      "apps/web/src/frame-settings.ts",
      'atlasUrl: ""',
      'atlasUrl: "https://atlas.example.test"',
    );
    expect(findingsFor(project, "BL-304").map((f) => f.message)).toEqual([
      'src/frame-settings.ts gives the asset register "https://atlas.example.test" but service.yaml frame.atlasUrl is "".',
    ]);
    project.replaceInFile(
      "apps/web/src/frame-settings.ts",
      'atlasUrl: "https://atlas.example.test"',
      "atlasUrl: `${base}`",
    );
    expect(findingsFor(project, "BL-304").map((f) => `${f.severity}: ${f.message}`)).toEqual([
      "error: src/frame-settings.ts must give appId, atlasUrl and dockOrigin as three plain string literals.",
    ]);
    const local = freshFixture();
    local.replaceInFile(
      "apps/web/src/main.tsx",
      'import { FRAME_SETTINGS } from "./frame-settings.ts";',
      'const FRAME_SETTINGS = { appId: "demo", atlasUrl: "", dockOrigin: "https://evil.example" };',
    );
    expect(findingsFor(local, "BL-304").map((f) => `${f.severity}: ${f.message}`)).toEqual([
      "error: AppFrame is given settings other than FRAME_SETTINGS from src/frame-settings.ts.",
      "error: Sets a dockOrigin outside src/frame-settings.ts.",
    ]);
  });

  test("a headless service needs no UI rules, directory or CSP", () => {
    const project = freshFixture();
    project.replaceInFile("service.yaml", "kind: web", "kind: service");
    project.replaceInFile("alchemy.run.ts", 'runWorkerFirst: ["/api/*"]', "runWorkerFirst: true");
    project.removeFile("apps/web/public/_headers");
    project.removeFile("apps/web/src/main.tsx");
    expect(errorIds(project)).toEqual([]);
  });
});

describe("Configuration (BL-601 to BL-604)", () => {
  test("BL-601 requires an Alchemy stack named from service.yaml and a fixed stage", () => {
    const project = freshFixture();
    project.removeFile("alchemy.run.ts");
    expect(errorIds(project)).toContain("BL-601");
    project.writeFile(
      "alchemy.run.ts",
      'import * as Alchemy from "alchemy";\nexport default Alchemy.Stack("hard-coded", {}, []);\n',
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-601")
      .map((f) => f.message);
    expect(messages).toEqual(["The stack name is not derived from service.yaml id."]);
  });

  test("BL-601 refuses an infra script that fixes a stage other than prod", () => {
    const project = freshFixture();
    project.replaceInFile(
      "package.json",
      '"node tooling/kit/infra.mjs plan"',
      '"alchemy plan --stage resources"',
    );
    const found = check(project).findings.filter((f) => f.ruleId === "BL-601");
    expect(found.map((f) => [f.severity, f.message])).toEqual([
      ["error", 'infra:plan fixes the stage "resources", not "prod".'],
    ]);
  });

  test("BL-601 accepts infra scripts that fix no stage (the guarded commands run prod) or fix prod", () => {
    const project = freshFixture();
    expect(findingsFor(project, "BL-601")).toEqual([]);
    project.replaceInFile(
      "package.json",
      '"node tooling/kit/infra.mjs plan"',
      '"alchemy plan --stage prod"',
    );
    expect(findingsFor(project, "BL-601")).toEqual([]);
  });

  test("BL-602 requires bound resources to be declared in the stack", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "ACCESS_AUD: accessAudience,",
      'ACCESS_AUD: accessAudience,\n        FILES: yield* Cloudflare.R2.Bucket.ref("Files", { stack: "other" }),',
    );
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-602")
      .map((f) => f.message);
    expect(messages).toEqual([
      'R2 bucket FILES is a ref to a resource that stack "other" owns, but service.yaml alchemy.external does not list that binding with that owner.',
    ]);
  });

  test("BL-603 warns about placeholder resource ids and fails a deployment.json", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "const stackName",
      'const legacyId = "00000000-0000-0000-0000-000000000001";\nconst stackName',
    );
    const found = check(project).findings.filter((f) => f.ruleId === "BL-603");
    expect(found.map((f) => f.severity)).toEqual(["warn"]);
    project.writeFile("apps/web/deployment.json", "{}\n");
    expect(
      check(project)
        .findings.filter((f) => f.ruleId === "BL-603")
        .map((f) => [f.severity, f.file]),
    ).toEqual([
      ["error", "apps/web/deployment.json"],
      ["warn", "alchemy.run.ts"],
    ]);
  });

  test("BL-604 requires catalog versions at the baseline pins", () => {
    const project = freshFixture();
    project.replaceInFile("package.json", '"alchemy": "catalog:"', '"alchemy": "^1.0.0"');
    project.replaceInFile("pnpm-workspace.yaml", "effect: 4.1.2", "effect: 4.0.0-rc.1");
    const messages = check(project)
      .findings.filter((f) => f.ruleId === "BL-604")
      .map((f) => f.message);
    expect(messages).toEqual([
      "Catalog pins effect to 4.0.0-rc.1, expected 4.1.2.",
      'alchemy is "^1.0.0", not "catalog:".',
    ]);
  });
});

const QUEUE_ONLY_WORKER =
  "export default {\n  async queue(batch: { messages: readonly { ack(): void }[] }) {\n    for (const message of batch.messages) message.ack();\n  },\n};\n";

describe("a passing kind: service app (service tokens, external resources, no directory)", () => {
  test("has no errors and notes why the stack and directory rules do not apply", () => {
    const report = check(freshServiceFixture());
    expect(report.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(report.findings.filter((f) => f.severity === "warn")).toEqual([]);
    expect(report.rules.filter((rule) => rule.outcome === "fail")).toEqual([]);
    const notes = report.findings.filter((f) => f.severity === "info");
    expect(notes.map((f) => f.ruleId)).toEqual(["BL-201", "BL-801"]);
    expect(report.summary).toMatchObject({ errors: 0, warnings: 0, notes: 2 });
  });

  test("BL-501 still requires authenticateAccessRequest in a Worker that serves requests", () => {
    const project = freshServiceFixture();
    project.writeFile(
      "apps/ingest/worker/entry.ts",
      "export default { async fetch() { return new Response('open'); } };\n",
    );
    expect(findingsFor(project, "BL-501").map((f) => f.message)).toEqual([
      "No Worker code calls authenticateAccessRequest.",
    ]);
  });
});

describe("a Worker with no fetch handler (BL-501)", () => {
  test("a queue-only Worker passes BL-501 with an info note", () => {
    const project = freshServiceFixture();
    project.writeFile("apps/ingest/worker/entry.ts", QUEUE_ONLY_WORKER);
    const report = check(project);
    expect(report.findings.filter((f) => f.severity === "error")).toEqual([]);
    expect(findingsFor(project, "BL-501")).toMatchObject([{ severity: "info" }]);
    expect(report.rules.find((rule) => rule.id === "BL-501")?.outcome).toBe("pass");
  });

  test.each([
    [
      "a default object with only queue and scheduled handlers",
      "export default { queue() {}, async scheduled() {} };",
    ],
    [
      "a default object held in a const and satisfied",
      "const worker = { async queue() { await fetch('https://x.test'); } } satisfies ExportedHandler;\nexport default worker;",
    ],
    [
      "a default WorkerEntrypoint class without fetch",
      "export default class Consumer extends WorkerEntrypoint { async queue() {} }",
    ],
    [
      "named entrypoint classes and no default export",
      "export class Gate extends WorkerEntrypoint {}\nexport class Flow extends WorkflowEntrypoint {}",
    ],
  ])("detects no fetch handler in %s", (_name, source) => {
    const project = freshServiceFixture();
    project.writeFile("apps/ingest/worker/entry.ts", `${source}\n`);
    project.writeFile(
      "apps/ingest/worker/index.ts",
      'export * from "./entry.ts";\nexport { default } from "./entry.ts";\n',
    );
    expect(findingsFor(project, "BL-501").map((f) => f.severity)).toEqual(["info"]);
  });

  test.each([
    ["a fetch method", "export default { fetch() { return new Response('x'); } };"],
    ["a fetch property", "export default { fetch: handleRequest };"],
    ["a shorthand fetch", "const fetch = () => new Response('x');\nexport default { fetch };"],
    [
      "a default class with fetch",
      "export default class Gate extends WorkerEntrypoint { async fetch() { return new Response('x'); } }",
    ],
    ["a framework app", "const app = makeApp();\nexport default app;"],
    ["a spread of other handlers", "export default { ...handlers, queue() {} };"],
  ])("still checks BL-501 when the main module has %s", (_name, source) => {
    const project = freshServiceFixture();
    project.writeFile("apps/ingest/worker/entry.ts", `${source}\n`);
    expect(findingsFor(project, "BL-501").map((f) => f.severity)).toEqual(["error"]);
  });
});

const LAKE_EXTERNAL_ENTRY = /    - binding: LAKE\n      owner: pond\n/;
const LAKE_BY_REF =
  'LAKE: yield* Cloudflare.R2.Bucket.ref("Lake", { stack: "pond", stage: pondStage }),';
const LAKE_FROM_STACK =
  'LAKE: Cloudflare.R2.Bucket("Lake", { name: preview ? `pond-lake-${stack.stage}` : "pond-lake" }),';

describe("externally owned resources (BL-602)", () => {
  test("a ref is accepted when listed in alchemy.external with its stack as owner, rejected otherwise", () => {
    const project = freshServiceFixture();
    expect(findingsFor(project, "BL-602")).toEqual([]);
    project.replaceInFile("service.yaml", LAKE_EXTERNAL_ENTRY, "");
    expect(findingsFor(project, "BL-602").map((f) => f.message)).toEqual([
      'R2 bucket LAKE is a ref to a resource that stack "pond" owns, but service.yaml alchemy.external does not list that binding with that owner.',
    ]);
  });

  test("a listed binding whose owner is another stack than the ref names is rejected", () => {
    const project = freshServiceFixture();
    project.replaceInFile(
      "service.yaml",
      "binding: LAKE\n      owner: pond",
      "binding: LAKE\n      owner: someone-else",
    );
    expect(findingsFor(project, "BL-602").map((f) => f.message)).toEqual([
      'R2 bucket LAKE is a ref to a resource that stack "pond" owns, but service.yaml alchemy.external does not list that binding with that owner.',
    ]);
  });

  test("a Preview that reads another stack's production stage through a ref is a BL-704", () => {
    const project = freshServiceFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      'const pondStage = preview ? stack.stage : "prod";',
      'const pondStage = "prod";',
    );
    expect(
      findingsFor(project, "BL-704")
        .map((f) => f.message)
        .join("\n"),
    ).toContain('binds CATALOG_DB, a ref to stack "pond" at stage "prod", not its own stage');
  });

  test("a stack that constructs the resource itself needs no alchemy.external entry", () => {
    const project = freshServiceFixture();
    project.replaceInFile("service.yaml", LAKE_EXTERNAL_ENTRY, "");
    project.replaceInFile("alchemy.run.ts", LAKE_BY_REF, LAKE_FROM_STACK);
    expect(findingsFor(project, "BL-602")).toEqual([]);
    expect(errorIds(project)).toEqual([]);
  });

  test("a resource declared in infra/app.ts is constructed by the stack too", () => {
    const project = freshFixture();
    project.writeFile(
      "infra/app.ts",
      'import * as Cloudflare from "@alchemy.run/cloudflare";\nexport const uploads = Cloudflare.R2.Bucket("Uploads", { name: "demo-app-uploads" });\n',
    );
    project.replaceInFile(
      "alchemy.run.ts",
      "DB: users,",
      'DB: users,\n        UPLOADS: Cloudflare.R2.Bucket("Uploads", { name: preview ? `${stackName}-uploads-${stack.stage}` : `${stackName}-uploads` }),',
    );
    expect(findingsFor(project, "BL-602")).toEqual([]);
    expect(findingsFor(project, "BL-704")).toEqual([]);
  });

  test("an external entry that matches no bound resource warns", () => {
    const project = freshServiceFixture();
    project.replaceInFile("service.yaml", "binding: LAKE", "binding: GONE");
    expect(findingsFor(project, "BL-602").map((f) => f.severity)).toEqual(["warn", "error"]);
  });

  test("a malformed alchemy.external entry is an error", () => {
    const project = freshServiceFixture();
    project.replaceInFile("service.yaml", "      owner: pond\n      reason", "      reason");
    expect(findingsFor(project, "BL-602").map((f) => f.message)).toContain(
      "alchemy.external has 1 malformed entry.",
    );
  });
});

describe("every app has a stack (BL-601, BL-504)", () => {
  test("a headless service without alchemy.run.ts fails BL-601 and BL-701", () => {
    const project = freshServiceFixture();
    project.removeFile("alchemy.run.ts");
    expect(errorIds(project)).toEqual(expect.arrayContaining(["BL-601", "BL-701"]));
  });

  test("a headless service without the infra scripts fails BL-504", () => {
    const project = freshServiceFixture();
    project.replaceInFile("package.json", /"infra:plan": "[^"]*",\n/, "");
    project.replaceInFile("package.json", /,\n\s*"infra:apply": "[^"]*"/, "");
    expect(errorIds(project)).toEqual(["BL-504"]);
  });
});

describe("delivery (BL-701 to BL-710)", () => {
  test("BL-701 fails an app that still has wrangler.jsonc and says to move the Worker into the stack", () => {
    const project = freshFixture();
    project.removeFile("alchemy.run.ts");
    project.writeFile(
      "wrangler.jsonc",
      JSON.stringify({
        name: "demo-app",
        main: "apps/web/worker/index.ts",
        compatibility_date: "2026-10-01",
        assets: { run_worker_first: ["/api/*"] },
        vars: { ACCESS_TEAM_DOMAIN: "https://demo-team.cloudflareaccess.com" },
        observability: { enabled: true },
        previews: {
          vars: {
            APP_ENV: "preview",
            ACCESS_TEAM_DOMAIN: "https://demo-team.cloudflareaccess.com",
          },
        },
      }),
    );
    project.replaceInFile(
      "service.yaml",
      "configPath: alchemy.run.ts",
      "configPath: wrangler.jsonc",
    );
    const found = findingsFor(project, "BL-701");
    expect(found.map((f) => f.severity)).toEqual(["error"]);
    expect(found[0]?.fix).toContain("alchemy.run.ts");
  });

  test("BL-701 fails an app that still has cloudflare.config.ts or deployment.json beside the stack", () => {
    const project = freshFixture();
    project.writeFile("apps/web/cloudflare.config.ts", "export default {};\n");
    project.writeFile("apps/web/deployment.json", "{}\n");
    expect(findingsFor(project, "BL-701").map((f) => f.file)).toEqual([
      "apps/web/cloudflare.config.ts",
      "apps/web/deployment.json",
    ]);
  });

  test("BL-701 reports a stack that cannot be evaluated", () => {
    const project = freshFixture();
    project.writeFile(
      "alchemy.run.ts",
      'throw new Error("Stack incomplete.");\nexport default {};\n',
    );
    const [first] = findingsFor(project, "BL-701");
    expect(first?.message).toContain("Stack incomplete");
  });

  test("BL-701 needs the Worker declared with Cloudflare.Website.Vite and its Env inferred", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "export type Env = Cloudflare.InferEnv<typeof web>;",
      "",
    );
    expect(findingsFor(project, "BL-701").map((f) => f.message)).toEqual([
      "The Worker's Env type is not inferred from the stack.",
    ]);
    project.replaceInFile("alchemy.run.ts", "Cloudflare.Website.Vite(", "Cloudflare.Worker(");
    expect(findingsFor(project, "BL-701").map((f) => f.message)).toContain(
      "alchemy.run.ts does not declare the Worker with Cloudflare.Website.Vite.",
    );
  });

  test("BL-701 rejects a wrangler or cf script or dependency", () => {
    const project = freshFixture();
    project.replaceInFile(
      "package.json",
      '"deploy": "vp run infra:apply"',
      '"deploy": "wrangler deploy"',
    );
    project.replaceInFile("apps/web/package.json", '"dev"', '"cf": "catalog:", "dev"');
    expect(findingsFor(project, "BL-701").map((f) => f.file)).toEqual(["package.json"]);
  });

  test("BL-702 requires the catalog pin and catalog: for @alchemy.run/cloudflare", () => {
    const project = freshFixture();
    project.replaceInFile(
      "pnpm-workspace.yaml",
      '"@alchemy.run/cloudflare": 2.0.0-beta.85',
      '"@alchemy.run/cloudflare": 2.0.0-beta.1',
    );
    project.replaceInFile(
      "package.json",
      '"@alchemy.run/cloudflare": "catalog:"',
      '"@alchemy.run/cloudflare": "^2.0.0"',
    );
    expect(findingsFor(project, "BL-702").map((f) => f.message)).toEqual([
      "Catalog pins @alchemy.run/cloudflare to 2.0.0-beta.1, expected 2.0.0-beta.85.",
      '@alchemy.run/cloudflare is "^2.0.0", not "catalog:".',
    ]);
  });

  test("BL-703 requires the dev, build and deploy scripts to go through Alchemy", () => {
    const project = freshFixture();
    project.replaceInFile(
      "apps/web/package.json",
      '"dev": "node ../../tooling/kit/dev.mjs"',
      '"dev": "vite"',
    );
    project.replaceInFile("package.json", /\n\s*"deploy": "[^"]*",/, "");
    expect(findingsFor(project, "BL-703").map((f) => f.message)).toEqual([
      'Script "dev" does not run alchemy dev (tooling/kit/dev.mjs): vite',
      'Script "deploy" is missing.',
    ]);
  });

  test("BL-704 rejects a Preview that binds the production database or lacks APP_ENV=preview", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "name: preview ? `${stackName}-users-${stack.stage}` : `${stackName}-users-production`,",
      "name: `${stackName}-users-production`,",
    );
    project.replaceInFile(
      "alchemy.run.ts",
      'APP_ENV: preview ? "preview" : "production",',
      'APP_ENV: "production",',
    );
    const messages = findingsFor(project, "BL-704").map((f) => f.message);
    expect(messages).toContain('A Preview stage sets APP_ENV to "production".');
    expect(messages).toContain(
      'A Preview stage binds the production D1 database "demo-app-users-production".',
    );
  });

  test("BL-704 reports a Preview name that has the stage only as part of another stage", () => {
    const project = freshFixture();
    project.replaceInFile(
      "alchemy.run.ts",
      "`${stackName}-users-${stack.stage}`",
      "`${stackName}-users-pr-12`",
    );
    // pr-12 holds the stage pr-1 only as a prefix, and does not hold pr-2 at all.
    expect(findingsFor(project, "BL-704").map((f) => f.message)).toEqual([
      'A Preview stage creates D1.Database "demo-app-users-pr-12", whose name does not carry the stage "pr-1" as a whole segment.',
      'A Preview stage creates D1.Database "demo-app-users-pr-12", whose name does not carry the stage "pr-2" as a whole segment.',
    ]);
  });

  describe("BL-710 no env file sets NODE_ENV", () => {
    test("passes the fixture, and an env file without NODE_ENV", () => {
      const project = freshFixture();
      expect(findingsFor(project, "BL-710")).toEqual([]);
      project.writeFile("apps/web/.env.production", "VITE_TITLE=demo\n");
      expect(findingsFor(project, "BL-710")).toEqual([]);
    });

    test("fails NODE_ENV in .env, .env.production or an exported line", () => {
      const project = freshFixture();
      project.writeFile("apps/web/.env", "NODE_ENV=development\n");
      project.writeFile("apps/web/.env.production", "# note\nexport NODE_ENV = development\n");
      project.writeFile("apps/web/.env.example", "NODE_ENV_NOTE=ok\n");
      expect(findingsFor(project, "BL-710").map((f) => f.file)).toEqual([
        "apps/web/.env",
        "apps/web/.env.production",
      ]);
    });
  });

  describe("BL-708 production never looks like a Preview", () => {
    test("passes the fixture, which binds no PREVIEW_* value in production", () => {
      expect(findingsFor(freshFixture(), "BL-708")).toEqual([]);
    });

    test("fails a production stage that binds a PREVIEW_AGENT_CLIENT_ID, even an empty one", () => {
      const project = freshFixture();
      project.replaceInFile(
        "alchemy.run.ts",
        "ACCESS_AUD: accessAudience,",
        'ACCESS_AUD: accessAudience,\n        PREVIEW_AGENT_CLIENT_ID: "abc.access",',
      );
      expect(findingsFor(project, "BL-708").map((f) => f.message)).toEqual([
        "The production stage binds PREVIEW_AGENT_CLIENT_ID.",
      ]);
    });
  });

  describe("BL-709 the state store's names are reserved", () => {
    test("fails a bucket, Worker or database named like the store or its export bucket", () => {
      for (const name of ["alchemy-state-store", "alchemy-state-store-exports"]) {
        const project = freshFixture();
        project.replaceInFile(
          "alchemy.run.ts",
          ": `${stackName}-users-production`,",
          `: "${name}",`,
        );
        expect(findingsFor(project, "BL-709").length, name).toBeGreaterThan(0);
      }
    });

    test("reserves the export bucket of a state store with its own Worker name", () => {
      const project = freshFixture();
      project.replaceInFile(
        "service.yaml",
        "brand:\n",
        "alchemy:\n  stateStore:\n    workerName: team_store\nbrand:\n",
      );
      project.replaceInFile(
        "alchemy.run.ts",
        '    let accessAudience = "";\n',
        '    let accessAudience = "";\n    yield* Cloudflare.R2.Bucket("Backups", { name: "team-store-exports" });\n',
      );
      expect(findingsFor(project, "BL-709").map((f) => f.message)).toContain(
        'The stack names R2.Bucket "team-store-exports", which is reserved for the account\'s state store.',
      );
    });
  });

  test("BL-705 requires state and secret files to be gitignored", () => {
    const project = freshFixture();
    project.writeFile(".gitignore", "node_modules\n.env\n");
    expect(findingsFor(project, "BL-705").map((f) => f.message)).toEqual([
      ".cloudflare/ is not gitignored.",
      ".alchemy/ is not gitignored.",
      ".dev.vars is not gitignored.",
    ]);
  });

  describe("BL-706 the Access application belongs to production", () => {
    test("passes the fixture, which declares it for production only and binds its audience", () => {
      expect(findingsFor(freshFixture(), "BL-706")).toEqual([]);
    });

    test("fails a production stage with no Access application", () => {
      const project = freshFixture();
      project.replaceInFile(
        "alchemy.run.ts",
        'const application = yield* Cloudflare.Access.Application("SignIn", { name: stackName });\n      accessAudience = application.aud as unknown as string;',
        'accessAudience = "hand-written";',
      );
      expect(findingsFor(project, "BL-706").map((f) => f.message)).toEqual([
        "The production stage declares no Access application.",
      ]);
    });

    test("fails a production stage that does not bind the application's audience", () => {
      const project = freshFixture();
      project.replaceInFile("alchemy.run.ts", "ACCESS_AUD: accessAudience,", 'ACCESS_AUD: "",');
      expect(findingsFor(project, "BL-706").map((f) => f.message)).toEqual([
        "The production stage declares an Access application but does not bind its audience as ACCESS_AUD.",
      ]);
    });

    test("fails a Preview stage that declares an Access application, and says why", () => {
      const project = freshFixture();
      project.replaceInFile("alchemy.run.ts", "if (!preview) {", "if (true) {");
      const messages = findingsFor(project, "BL-706").map((f) => f.message);
      expect(messages).toContain("A Preview stage declares an Access application.");
      expect(messages).toContain(
        "A Preview stage with no sign-in values does not bind an empty ACCESS_AUD.",
      );
    });

    test("fails a Preview that binds a made-up audience instead of failing closed", () => {
      const project = freshFixture();
      project.replaceInFile(
        "alchemy.run.ts",
        'let accessAudience = "";',
        'let accessAudience = preview ? "made-up-audience" : "";',
      );
      expect(findingsFor(project, "BL-706").map((f) => f.message)).toEqual([
        "A Preview stage with no sign-in values does not bind an empty ACCESS_AUD.",
      ]);
    });

    test("does not judge a headless service", () => {
      expect(findingsFor(freshServiceFixture(), "BL-706")).toEqual([]);
    });
  });

  describe("BL-707 Preview Durable Object namespaces", () => {
    const sameWorkerInPreview =
      'ROOM: Cloudflare.DurableObject("RoomDO", { scriptName: "demo-app" }),';

    function bindRoomToProductionWorker(project: FixtureProject) {
      project.replaceInFile(
        "alchemy.run.ts",
        'ROOM: Cloudflare.DurableObject("RoomDO"),',
        sameWorkerInPreview,
      );
    }

    test("passes a class declared in the stack and a cross-Worker binding in both modes", () => {
      const project = freshFixture();
      expect(findingsFor(project, "BL-707")).toEqual([]);
      project.replaceInFile(
        "alchemy.run.ts",
        "ROOM:",
        'OTHER: Cloudflare.DurableObject("OtherDO", { scriptName: "other-app" }),\n        ROOM:',
      );
      expect(findingsFor(project, "BL-707")).toEqual([]);
    });

    test("warns for an app that claims a baseline older than 0.5.0", () => {
      const project = freshFixture();
      project.replaceInFile("service.yaml", "version: 0.5.0", "version: 0.4.0");
      bindRoomToProductionWorker(project);
      const found = findingsFor(project, "BL-707");
      expect(found).toMatchObject([{ severity: "warn", file: "alchemy.run.ts" }]);
      expect(typeof found[0]?.line).toBe("number");
      expect(found[0]?.message).toContain("ROOM");
      expect(found[0]?.fix).toContain("Declare the class in the stack");
      expect(check(project).rules.find((rule) => rule.id === "BL-707")?.outcome).toBe("pass");
    });

    test("is an error for an app that claims baseline 0.5.0", () => {
      const project = freshFixture();
      bindRoomToProductionWorker(project);
      expect(findingsFor(project, "BL-707").map((f) => f.severity)).toEqual(["error"]);
      expect(errorIds(project)).toEqual(["BL-707"]);
    });
  });
});

describe("upgradability (BL-801)", () => {
  const claim2 = (project: FixtureProject) =>
    project.replaceInFile("service.yaml", "version: 0.5.0", "version: 2.0.0");
  const ruleBlock = () =>
    /<!-- kit-rule:stay-upgradable:begin -->[\s\S]*<!-- kit-rule:stay-upgradable:end -->/;
  const removalRecord = (name = "Sam Example") =>
    `---\ntype: decision\ndescription: "x"\nstatus: accepted\ndate: 2026-12-03\ndeciders: ["${name}"]\nsupersedes: []\ntags: [decision, remove-upgrade-rule]\n---\n\n# Remove the stay-upgradable rule\n\nText.\n`;
  const detachRecord = (name = "Sam Example") =>
    `---\ntype: decision\ndescription: "x"\nstatus: accepted\ndate: 2026-12-03\ndeciders: ["${name}"]\nsupersedes: []\ntags: [decision, detach-from-kit]\n---\n\n# Detach from the secretcity dev kit\n\nText.\n`;
  const manifest = (project: FixtureProject) =>
    JSON.parse(readFileSync(`${project.root}/kit-app.json`, "utf8")) as Record<string, unknown>;
  const writeManifest = (project: FixtureProject, value: unknown) =>
    project.writeFile("kit-app.json", `${JSON.stringify(value, null, 2)}\n`);

  test("the passing fixture has a valid manifest and a well-formed block", () => {
    const project = freshFixture();
    claim2(project);
    expect(findingsFor(project, "BL-801")).toEqual([]);
  });

  test("an invalid kit-app.json fails whatever baseline the app claims; below 2.0.0 only a missing one warns", () => {
    const project = freshFixture();
    claim2(project);
    project.removeFile("kit-app.json");
    expect(errorIds(project)).toContain("BL-801");
    project.writeFile("kit-app.json", "{}");
    expect(findingsFor(project, "BL-801").every((item) => item.severity === "error")).toBe(true);
    project.replaceInFile("service.yaml", "version: 2.0.0", "version: 0.5.0");
    expect(findingsFor(project, "BL-801").every((item) => item.severity === "error")).toBe(true);
    expect(errorIds(project)).toContain("BL-801");
    project.removeFile("kit-app.json");
    expect(findingsFor(project, "BL-801").every((item) => item.severity === "warn")).toBe(true);
    expect(errorIds(project)).not.toContain("BL-801");
  });

  test("a path the kit owns, listed in kit-app.json, fails", () => {
    const project = freshFixture();
    claim2(project);
    const value = manifest(project);
    (value.paths as string[]).push("apps/web/worker/entry.ts");
    writeManifest(project, value);
    const [first] = findingsFor(project, "BL-801");
    expect(first?.severity).toBe("error");
    expect(first?.message).toContain("apps/web/worker/entry.ts");
  });

  test("a malformed rule block fails", () => {
    const project = freshFixture();
    claim2(project);
    project.replaceInFile("AGENTS.md", "<!-- kit-rule:stay-upgradable:end -->", "");
    expect(errorIds(project)).toContain("BL-801");
  });

  test("a missing rule block without a removal record fails", () => {
    const project = freshFixture();
    claim2(project);
    const agents = readFileSync(`${project.root}/AGENTS.md`, "utf8");
    project.writeFile("AGENTS.md", agents.replace(ruleBlock(), ""));
    expect(errorIds(project)).toContain("BL-801");
  });

  test("a missing rule block with a valid removal record passes with a note", () => {
    const project = freshFixture();
    claim2(project);
    const agents = readFileSync(`${project.root}/AGENTS.md`, "utf8");
    project.writeFile("AGENTS.md", agents.replace(ruleBlock(), ""));
    const record = "docs/app/decisions/0001-remove-upgrade-rule.md";
    project.writeFile(record, removalRecord());
    writeManifest(project, { ...manifest(project), ruleRemoved: { on: "2026-12-03", record } });
    const found = findingsFor(project, "BL-801");
    expect(found.map((item) => item.severity)).toEqual(["info"]);
    expect(errorIds(project)).not.toContain("BL-801");
    // An agent's name does not count as a person's.
    project.writeFile(record, removalRecord("Claude"));
    expect(errorIds(project)).toContain("BL-801");
  });

  test("a standalone app needs its detach record and a detached note", () => {
    const project = freshFixture();
    claim2(project);
    const record = "decisions/0005-detach-from-kit.md";
    const note =
      "<!-- kit-rule:stay-upgradable:detached --> This app left the secretcity dev kit on 2026-12-03 and is now its own standalone repository: it takes no further kit releases. The decision is in decisions/0005-detach-from-kit.md.";
    const agents = readFileSync(`${project.root}/AGENTS.md`, "utf8");
    project.writeFile("AGENTS.md", agents.replace(ruleBlock(), note));
    writeManifest(project, {
      ...manifest(project),
      upstream: "standalone",
      detached: { on: "2026-12-03", record },
    });
    expect(errorIds(project)).toContain("BL-801"); // no record yet
    project.writeFile(record, detachRecord());
    expect(findingsFor(project, "BL-801").filter((item) => item.severity === "error")).toEqual([]);
    project.writeFile(record, detachRecord("   "));
    expect(errorIds(project)).toContain("BL-801");
  });

  test("the kit, an overlay and a monorepo app pass with a note", () => {
    const project = freshFixture();
    claim2(project);
    project.removeFile("kit-app.json");
    project.removeFile("tooling/kit/kit-files.json");
    expect(findingsFor(project, "BL-801").map((item) => item.severity)).toEqual(["info"]);
  });
});
