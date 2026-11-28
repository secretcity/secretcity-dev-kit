import { describe, expect, test } from "vite-plus/test";
import {
  buildVerificationReport,
  DEFAULT_HEADING_TEXT,
  formatReportHeading,
  renderVerificationMarkdown,
  VERIFICATION_REPORT_HEADING,
  type PageVerification,
  type VerificationInput,
} from "./verification-report.ts";

const GENERATED_AT = new Date("2026-11-08T03:00:00Z");

const cleanPage: PageVerification = {
  path: "/profile",
  status: 200,
  consoleErrors: [],
  failedRequests: [],
  contrastIssues: { light: [], dark: [] },
  screenshots: [
    { file: "screenshots/profile-light-1280.png", mode: "light", width: 1280 },
    { file: "screenshots/profile-dark-390.png", mode: "dark", width: 390 },
  ],
};

function inputWith(page: PageVerification): VerificationInput {
  return {
    app: "kit",
    previewUrl: "https://pr-4-secretcity-dev-kit.example.workers.dev",
    generatedAt: GENERATED_AT,
    checks: [{ name: "health route /api/health", status: "pass", detail: "HTTP 200, status ok" }],
    pages: [page],
  };
}

describe("buildVerificationReport", () => {
  test("passes when every check passes", () => {
    const report = buildVerificationReport(inputWith(cleanPage));
    expect(report.outcome).toBe("pass");
    expect(report.generatedAt).toBe("2026-11-08T03:00:00.000Z");
  });

  test("fails on a console error, a failed request, a bad status or a contrast issue", () => {
    const broken: PageVerification[] = [
      { ...cleanPage, consoleErrors: ["Uncaught TypeError"] },
      {
        ...cleanPage,
        failedRequests: [{ url: "https://x.test/api/app/me", status: 500, reason: "HTTP 500" }],
      },
      { ...cleanPage, status: 403 },
      { ...cleanPage, status: undefined },
      {
        ...cleanPage,
        contrastIssues: {
          light: [],
          dark: [
            {
              kind: "text",
              ratio: 2.1,
              need: 4.5,
              foreground: "#777777",
              background: "#000000",
              element: 'p "Hi"',
            },
          ],
        },
      },
    ];
    for (const page of broken) {
      expect(buildVerificationReport(inputWith(page)).outcome).toBe("fail");
    }
  });

  test("a skipped check never fails the report", () => {
    const report = buildVerificationReport({
      ...inputWith(cleanPage),
      checks: [{ name: "signed-in shell renders", status: "skipped", detail: "no UI" }],
    });
    expect(report.outcome).toBe("pass");
  });

  test("a failing top-level check fails the report", () => {
    const report = buildVerificationReport({
      ...inputWith(cleanPage),
      checks: [{ name: "health route /api/health", status: "fail", detail: "HTTP 503" }],
    });
    expect(report.outcome).toBe("fail");
  });
});

describe("renderVerificationMarkdown", () => {
  test("starts with the heading the PR queue tool looks for", () => {
    const markdown = renderVerificationMarkdown(buildVerificationReport(inputWith(cleanPage)));
    expect(markdown.split("\n")[0]).toBe(VERIFICATION_REPORT_HEADING);
    expect(VERIFICATION_REPORT_HEADING).toBe("## Verification report");
  });

  test("lists checks, screenshots and the section the reviewing agent fills in", () => {
    const markdown = renderVerificationMarkdown(buildVerificationReport(inputWith(cleanPage)));
    expect(markdown).toContain("**Pass** for `kit`");
    expect(markdown).toContain("| /profile loads | pass | HTTP 200 |");
    expect(markdown).toContain("`/profile` dark 390 px: `screenshots/profile-dark-390.png`");
    expect(markdown).toContain("### Looked at");
  });

  test("names each contrast issue with its colours and keeps table cells on one line", () => {
    const markdown = renderVerificationMarkdown(
      buildVerificationReport(
        inputWith({
          ...cleanPage,
          consoleErrors: ["first | second\nthird"],
          contrastIssues: {
            light: [
              {
                kind: "icon",
                ratio: 1.9,
                need: 3,
                foreground: "#aaaaaa",
                background: "#ffffff",
                element: "svg",
              },
            ],
            dark: [],
          },
        }),
      ),
    );
    expect(markdown).toContain("**Fail**");
    expect(markdown).toContain("`/profile` light: icon 1.9:1, needs 3:1 (#aaaaaa on #ffffff) svg");
    expect(markdown).toContain("1: first \\| second third");
  });

  test("a custom heading replaces the first line and nothing else changes", () => {
    const report = buildVerificationReport(inputWith(cleanPage));
    const custom = renderVerificationMarkdown(report, formatReportHeading("UI verification"));
    const standard = renderVerificationMarkdown(report);
    expect(custom.split("\n")[0]).toBe("## UI verification");
    expect(custom.split("\n").slice(1)).toEqual(standard.split("\n").slice(1));
  });
});

describe("formatReportHeading", () => {
  test("makes a level-two heading, with or without the hashes typed", () => {
    expect(DEFAULT_HEADING_TEXT).toBe("Verification report");
    expect(formatReportHeading(DEFAULT_HEADING_TEXT)).toBe(VERIFICATION_REPORT_HEADING);
    expect(formatReportHeading("UI verification")).toBe("## UI verification");
    expect(formatReportHeading("## UI verification ")).toBe("## UI verification");
  });

  test("rejects empty and multi-line text", () => {
    expect(() => formatReportHeading("")).toThrow("--heading");
    expect(() => formatReportHeading("##  ")).toThrow("--heading");
    expect(() => formatReportHeading("a\nb")).toThrow("--heading");
  });
});
