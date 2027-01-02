/** The colour scheme a page is rendered and screenshotted in. */
export type ColorMode = "light" | "dark";

/** Outcome of one check. `skipped` records why a check did not apply; it never fails the report. */
export type CheckStatus = "pass" | "fail" | "skipped";

/** One named check with its outcome and the evidence a reviewer needs. */
export interface CheckResult {
  readonly name: string;
  readonly status: CheckStatus;
  readonly detail: string;
}

/** A same-origin request that failed or answered with an error status. */
export interface FailedRequest {
  readonly url: string;
  /** HTTP status, or `undefined` when the request never completed. */
  readonly status: number | undefined;
  readonly reason: string;
}

/** One colour contrast problem found by the in-page audit. */
export interface ContrastIssue {
  /** `text`, `placeholder`, `field-boundary`, `icon`, `chart-text` or `chart-mark`. */
  readonly kind: string;
  readonly ratio: number;
  readonly need: number;
  readonly foreground: string;
  readonly background: string;
  /** The element, e.g. `button "Save"`. */
  readonly element: string;
}

/** A saved screenshot, relative to the report folder. */
export interface Screenshot {
  readonly file: string;
  readonly mode: ColorMode;
  /** Viewport width in CSS pixels. */
  readonly width: number;
}

/** What loading and auditing one page found. */
export interface PageVerification {
  /** Path from the Preview origin, e.g. `/profile`. */
  readonly path: string;
  /** Light navigation. A missing status means the visit did not complete. */
  readonly status: number | undefined;
  /** Dark navigation. Null when incomplete, omitted in older reports. */
  readonly darkStatus?: number | null;
  readonly consoleErrors: readonly string[];
  readonly failedRequests: readonly FailedRequest[];
  /** Contrast issues per colour mode, measured at the desktop width. */
  readonly contrastIssues: Readonly<Record<ColorMode, readonly ContrastIssue[]>>;
  readonly screenshots: readonly Screenshot[];
  /** Set when the page's work hit the per-page deadline; what it gathered before is kept. */
  readonly timedOut?: {
    readonly mode: ColorMode;
    /** The step it was in, e.g. `contrast audit`. */
    readonly step: string;
    readonly afterMs: number;
  };
}

/** Everything the builder needs; no secrets, no network. */
export interface VerificationInput {
  readonly app: string;
  readonly previewUrl: string;
  readonly generatedAt: Date;
  /** Health route and signed-in shell checks, in the order they ran. */
  readonly checks: readonly CheckResult[];
  readonly pages: readonly PageVerification[];
}

/** The verification report: structured for tools, rendered for the pull request. */
export interface VerificationReport {
  readonly app: string;
  readonly previewUrl: string;
  readonly generatedAt: string;
  readonly outcome: "pass" | "fail";
  readonly checks: readonly CheckResult[];
  readonly pages: readonly PageVerification[];
}

/** The line every markdown report starts with by default; the PR queue tool looks for it. */
export const VERIFICATION_REPORT_HEADING = "## Verification report";

/** The default `--heading` text, the part of {@link VERIFICATION_REPORT_HEADING} after `## `. */
export const DEFAULT_HEADING_TEXT = "Verification report";

/**
 * Turns the `--heading` text into the report's first line, `## <text>`. A leading `#` run the
 * caller typed is dropped, so `UI verification` and `## UI verification` give the same line. Throws
 * on empty text or text that spans lines, because the first line is what readers match on.
 */
export function formatReportHeading(text: string): string {
  const heading = text.replace(/^\s*#+\s*/, "").trim();
  if (heading === "" || /[\r\n]/.test(heading)) {
    throw new Error("--heading must be one non-empty line of text");
  }
  return `## ${heading}`;
}

function loaded(status: number | undefined | null): boolean {
  return status != null && status >= 200 && status < 400;
}

function navigationDetail(status: number | undefined | null): string {
  return status == null ? "navigation did not complete" : `HTTP ${status}`;
}

function pageChecks(page: PageVerification): readonly CheckResult[] {
  const contrastCount = page.contrastIssues.light.length + page.contrastIssues.dark.length;
  const bothLoaded =
    loaded(page.status) && (page.darkStatus === undefined || loaded(page.darkStatus));
  const detail =
    page.darkStatus === undefined || page.darkStatus === page.status
      ? navigationDetail(page.status)
      : `light ${navigationDetail(page.status)}, dark ${navigationDetail(page.darkStatus)}`;
  const timeout = page.timedOut;
  return [
    ...(timeout === undefined
      ? []
      : [
          {
            name: `${page.path} finishes in time`,
            status: "fail" as const,
            detail: `page ${page.path} (${timeout.mode}) stopped after ${timeout.afterMs / 1000} s in ${timeout.step}`,
          },
        ]),
    {
      name: `${page.path} loads`,
      status: bothLoaded ? "pass" : "fail",
      detail,
    },
    {
      name: `${page.path} has no console errors`,
      status: page.consoleErrors.length === 0 ? "pass" : "fail",
      detail:
        page.consoleErrors.length === 0
          ? "none"
          : `${page.consoleErrors.length}: ${page.consoleErrors[0]}`,
    },
    {
      name: `${page.path} has no failed same-origin requests`,
      status: page.failedRequests.length === 0 ? "pass" : "fail",
      detail:
        page.failedRequests.length === 0
          ? "none"
          : page.failedRequests
              .map((request) => `${request.status ?? request.reason} ${request.url}`)
              .join("; "),
    },
    {
      name: `${page.path} passes the contrast audit`,
      status: contrastCount === 0 ? "pass" : "fail",
      detail:
        contrastCount === 0
          ? "light and dark"
          : `${page.contrastIssues.light.length} light, ${page.contrastIssues.dark.length} dark`,
    },
  ];
}

/** Every check in the report, the page checks derived from what each page observed. */
export function listAllChecks(
  report: Pick<VerificationReport, "checks" | "pages">,
): readonly CheckResult[] {
  return [...report.checks, ...report.pages.flatMap(pageChecks)];
}

/** Builds the report from observations; fails when any check fails. */
export function buildVerificationReport(input: VerificationInput): VerificationReport {
  const report = {
    app: input.app,
    previewUrl: input.previewUrl,
    generatedAt: input.generatedAt.toISOString(),
    checks: input.checks,
    pages: input.pages,
  };
  const failed = listAllChecks(report).some((check) => check.status === "fail");
  return { ...report, outcome: failed ? "fail" : "pass" };
}

const STATUS_MARK: Readonly<Record<CheckStatus, string>> = {
  pass: "pass",
  fail: "FAIL",
  skipped: "skipped",
};

function escapeCell(text: string): string {
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

/**
 * Renders the report as the markdown a pull request comment carries. It starts with `heading`
 * ({@link VERIFICATION_REPORT_HEADING} unless the caller asked for another, e.g. `## UI verification`).
 * The reviewing agent adds what it saw in the screenshots.
 */
export function renderVerificationMarkdown(
  report: VerificationReport,
  heading: string = VERIFICATION_REPORT_HEADING,
): string {
  const lines = [
    heading,
    "",
    `**${report.outcome === "pass" ? "Pass" : "Fail"}** for \`${report.app}\` at ${report.previewUrl} (${report.generatedAt}).`,
    "",
    "| Check | Result | Detail |",
    "| --- | --- | --- |",
    ...listAllChecks(report).map(
      (check) =>
        `| ${escapeCell(check.name)} | ${STATUS_MARK[check.status]} | ${escapeCell(check.detail)} |`,
    ),
  ];
  const issueLines = report.pages.flatMap((page) =>
    (["light", "dark"] as const).flatMap((mode) =>
      page.contrastIssues[mode]
        .slice(0, 10)
        .map(
          (issue) =>
            `- \`${page.path}\` ${mode}: ${issue.kind} ${issue.ratio}:1, needs ${issue.need}:1 (${issue.foreground} on ${issue.background}) ${issue.element}`,
        ),
    ),
  );
  if (issueLines.length > 0) lines.push("", "### Contrast issues", "", ...issueLines);
  const shots = report.pages.flatMap((page) => page.screenshots.map((shot) => ({ page, shot })));
  if (shots.length > 0) {
    lines.push(
      "",
      "### Screenshots",
      "",
      "Light and dark, 1280 px and 390 px, in `screenshots/`:",
      "",
    );
    lines.push(
      ...shots.map(
        ({ page, shot }) => `- \`${page.path}\` ${shot.mode} ${shot.width} px: \`${shot.file}\``,
      ),
    );
  }
  lines.push(
    "",
    "### Looked at",
    "",
    "_The reviewing agent records here what it checked in the screenshots against docs/design-system.md, and anything it could not verify._",
    "",
  );
  return lines.join("\n");
}
