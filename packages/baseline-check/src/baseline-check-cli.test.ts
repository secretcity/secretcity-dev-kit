import { afterEach, expect, test, vi } from "vite-plus/test";
import { formatReport, runCommandLine } from "./baseline-check-cli.ts";
import { createFixtureProject, type FixtureProject } from "./fixture-project.ts";
import type { BaselineReport } from "./baseline-check-types.ts";

let fixture: FixtureProject | undefined;

afterEach(() => {
  fixture?.dispose();
  fixture = undefined;
  vi.restoreAllMocks();
});

test("the command line exits 0 and prints JSON for a conforming app", async () => {
  fixture = createFixtureProject();
  const output = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const code = await runCommandLine(["apps/web", "--json", "--repo-root", "."], fixture.root);
  expect(code).toBe(0);
  const report = JSON.parse(String(output.mock.calls[0]?.[0])) as BaselineReport;
  expect(report.app).toBe("demo");
  expect(report.summary.errors).toBe(0);
});

test("the command line exits 1 and prints file:line with a fix when a rule fails", async () => {
  fixture = createFixtureProject();
  fixture.replaceInFile(
    "apps/web/cloudflare.config.ts",
    /ACCESS_TEAM_DOMAIN: text\("[^"]*"\)/g,
    'ACCESS_TEAM_DOMAIN: text("")',
  );
  const output = vi.spyOn(console, "log").mockImplementation(() => undefined);
  const code = await runCommandLine(["apps/web", "--repo-root", "."], fixture.root);
  expect(code).toBe(1);
  const text = String(output.mock.calls[0]?.[0]);
  expect(text).toMatch(/error BL-502 apps\/web\/cloudflare\.config\.ts:\d+/);
  expect(text).toContain("fix: Bind it from service.yaml");
  expect(text).toContain("manual BL-706");
});

test("the command line rejects a missing app directory argument", async () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
  expect(await runCommandLine([], "/tmp")).toBe(2);
  expect(error).toHaveBeenCalled();
});

test("formatReport summarises counts", () => {
  const text = formatReport({
    app: "demo",
    baselineVersion: "0.5.0",
    summary: { errors: 0, warnings: 0, notes: 0, manual: 0 },
    rules: [],
    findings: [],
    manual: [],
  });
  expect(text).toContain("0 error(s), 0 warning(s), 0 note(s), 0 manual check(s).");
});
