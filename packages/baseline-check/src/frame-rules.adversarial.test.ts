// Adversarial cases for the frame rules (the assistant origin and the CSP frame source). Each test states
// what the baseline must refuse; a failing test is a case the checker lets through today.
import { afterEach, describe, expect, test } from "vite-plus/test";
import { runBaselineCheck } from "./run-baseline-check.ts";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";

let fixture: FixtureProject | undefined;
afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
});

function fresh(): FixtureProject {
  fixture = createFixtureProject();
  // Claim the release these rules ship in, so every frame finding is an error.
  fixture.replaceInFile("service.yaml", "version: 0.5.0", "version: 0.8.0");
  return fixture;
}

function findings(project: FixtureProject, ruleId: string) {
  return runBaselineCheck({
    appDirectory: project.appDirectory,
    repoRoot: project.root,
    now: new Date("2026-11-08T00:00:00Z"),
  }).findings.filter((f) => f.ruleId === ruleId);
}

const setPolicy = (project: FixtureProject, from: string, to: string) =>
  project.replaceInFile("apps/web/public/_headers", from, to);

describe("probe: BL-505 frames from another origin while no dock origin is set", () => {
  test("positive control: frame-src * is refused", () => {
    const project = fresh();
    setPolicy(project, "connect-src 'self';", "connect-src 'self'; frame-src *;");
    expect(findings(project, "BL-505").length).toBeGreaterThan(0);
  });

  test("child-src * (frame-src falls back to child-src) is refused", () => {
    const project = fresh();
    setPolicy(project, "connect-src 'self';", "connect-src 'self'; child-src *;");
    expect(findings(project, "BL-505").length).toBeGreaterThan(0);
  });

  test("default-src * with no frame-src (frames fall back to default-src) is refused", () => {
    const project = fresh();
    setPolicy(project, "default-src 'self'", "default-src *");
    expect(findings(project, "BL-505").length).toBeGreaterThan(0);
  });

  test("an upper-case FRAME-SRC * (directive names are case-insensitive) is refused", () => {
    const project = fresh();
    setPolicy(project, "connect-src 'self';", "connect-src 'self'; FRAME-SRC *;");
    expect(findings(project, "BL-505").length).toBeGreaterThan(0);
  });

  test("a path rule that detaches the policy and serves a wider one is refused", () => {
    const project = fresh();
    project.replaceInFile(
      "apps/web/public/_headers",
      /$/,
      "\n/embed/*\n  ! Content-Security-Policy\n  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; frame-src *\n",
    );
    expect(findings(project, "BL-505").length).toBeGreaterThan(0);
  });
});

describe("probe: BL-505 with the dock origin configured", () => {
  test("an earlier upper-case FRAME-SRC * wins in the browser over the generated frame-src", () => {
    const project = fresh();
    project.replaceInFile(
      "service.yaml",
      /$/,
      'frame:\n  dockOrigin: https://os.example.test\n  atlasUrl: ""\n',
    );
    project.replaceInFile(
      "apps/web/src/frame-settings.ts",
      'dockOrigin: ""',
      'dockOrigin: "https://os.example.test"',
    );
    // The browser parses directive names case-insensitively and keeps the first of a name.
    setPolicy(
      project,
      "default-src 'self';",
      "default-src 'self'; FRAME-SRC *; frame-src https://os.example.test;",
    );
    expect(findings(project, "BL-304")).toEqual([]);
    expect(findings(project, "BL-505").length).toBeGreaterThan(0);
  });
});

describe("probe: BL-505 and the app's own framing (clickjacking)", () => {
  test("a policy with no frame-ancestors (the app can be framed by any site) is refused", () => {
    const project = fresh();
    // The fixture now carries the kit's `frame-ancestors 'none'` (the rule this probe asked for
    // would otherwise fail the passing fixture), so the probe takes it out first.
    setPolicy(project, "; frame-ancestors 'none'", "");
    expect(findings(project, "BL-505").length).toBeGreaterThan(0);
  });
});

describe("probe: BL-304 frames of another origin in app code", () => {
  test('positive control: <iframe src="https://evil.example"> is refused', () => {
    const project = fresh();
    project.writeFile(
      "apps/web/src/extra.tsx",
      'export const f = <iframe src="https://evil.example/x" title="x" />;\n',
    );
    expect(findings(project, "BL-304").length).toBeGreaterThan(0);
  });

  test('a protocol-relative <iframe src="//evil.example"> is refused', () => {
    const project = fresh();
    project.writeFile(
      "apps/web/src/extra.tsx",
      'export const f = <iframe src="//evil.example/x" title="x" />;\n',
    );
    expect(findings(project, "BL-304").length).toBeGreaterThan(0);
  });

  test('an upper-case scheme <iframe src="HTTPS://evil.example"> is refused', () => {
    const project = fresh();
    project.writeFile(
      "apps/web/src/extra.tsx",
      'export const f = <iframe src="HTTPS://evil.example/x" title="x" />;\n',
    );
    expect(findings(project, "BL-304").length).toBeGreaterThan(0);
  });

  test("AppFrame given settings other than FRAME_SETTINGS (a dock origin of its own) is refused", () => {
    const project = fresh();
    project.replaceInFile(
      "apps/web/src/main.tsx",
      "settings={FRAME_SETTINGS}",
      'settings={{ ...FRAME_SETTINGS, dockOrigin: "https://evil.example" }}',
    );
    expect(findings(project, "BL-304").length).toBeGreaterThan(0);
  });

  test("frame-settings.ts whose dockOrigin is not a plain literal is refused", () => {
    const project = fresh();
    project.replaceInFile(
      "apps/web/src/frame-settings.ts",
      'dockOrigin: ""',
      'dockOrigin: "" || "https://evil.example"',
    );
    expect(findings(project, "BL-304").length).toBeGreaterThan(0);
  });
});

describe("probe: badges an app draws by hand", () => {
  test("positive control: a hex colour on a Kumo Badge is refused (BL-402)", () => {
    const project = fresh();
    project.writeFile(
      "apps/web/src/chip.tsx",
      'import { Badge } from "@cloudflare/kumo";\nexport const c = <Badge className="bg-[#123456]">v4</Badge>;\n',
    );
    expect(findings(project, "BL-402").length).toBeGreaterThan(0);
  });

  test("the removed .tag-chip class used in app code is reported", () => {
    const project = fresh();
    project.writeFile(
      "apps/web/src/chip.tsx",
      'export const c = <span className="tag-chip">Grocery</span>;\n',
    );
    const all = runBaselineCheck({
      appDirectory: project.appDirectory,
      repoRoot: project.root,
      now: new Date("2026-11-08T00:00:00Z"),
    }).findings.filter((f) => f.file.endsWith("chip.tsx"));
    expect(all.length).toBeGreaterThan(0);
  });

  test("a raw Kumo Badge in app code (default variant: solid ink) is reported", () => {
    const project = fresh();
    project.writeFile(
      "apps/web/src/chip.tsx",
      'import { Badge } from "@cloudflare/kumo";\nexport const c = <Badge variant="neutral">v4</Badge>;\n',
    );
    const all = runBaselineCheck({
      appDirectory: project.appDirectory,
      repoRoot: project.root,
      now: new Date("2026-11-08T00:00:00Z"),
    }).findings.filter((f) => f.file.endsWith("chip.tsx"));
    expect(all.length).toBeGreaterThan(0);
  });
});
