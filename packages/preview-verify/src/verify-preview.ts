import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AccessCredentials } from "./access-credentials.ts";
import {
  DEFAULT_HEALTH_PATH,
  evaluateHealthResponse,
  evaluateShell,
  pageSlug,
  redactSecrets,
} from "./page-checks.ts";
import type { PreviewBrowser } from "./preview-browser.ts";
import {
  buildVerificationReport,
  renderVerificationMarkdown,
  type CheckResult,
  type ColorMode,
  type ContrastIssue,
  type PageVerification,
  type Screenshot,
  type VerificationReport,
} from "./verification-report.ts";

/** Screenshot widths: desktop and phone, in CSS pixels. */
export const SCREENSHOT_WIDTHS: readonly number[] = [1280, 390];

const COLOR_MODES: readonly ColorMode[] = ["light", "dark"];

/** What a verification run needs. The browser and fetch are injected so tests need no network. */
export interface VerifyPreviewOptions {
  readonly app: string;
  /**
   * What the Preview is. `web` serves the signed-in shell and gets every check; `service` is
   * headless and gets the health check only; `site` is a static site (no health route, no signed-in
   * shell) and gets the page checks and screenshots only.
   */
  readonly kind: "web" | "service" | "site";
  /** The report's first line. Defaults to `## Verification report`. */
  readonly heading?: string;
  readonly previewUrl: string;
  readonly pagePaths: readonly string[];
  readonly healthPath?: string;
  readonly outDirectory: string;
  readonly credentials: AccessCredentials;
  /** Services run without a browser. */
  readonly browser: PreviewBrowser | undefined;
  readonly fetchHealth: (
    url: string,
    headers: Readonly<Record<string, string>>,
  ) => Promise<{
    readonly status: number;
    readonly body: unknown;
  }>;
  readonly now: Date;
  /** Longest one page may take before the run names it, fails it and goes on. Defaults to {@link PAGE_TIMEOUT_MS}. */
  readonly pageTimeoutMs?: number;
}

async function checkHealth(options: VerifyPreviewOptions): Promise<CheckResult> {
  const healthPath = options.healthPath ?? DEFAULT_HEALTH_PATH;
  try {
    const preview = new URL(options.previewUrl);
    const health = new URL(healthPath, preview);
    if (health.origin !== preview.origin || !["https:", "http:"].includes(health.protocol)) {
      return {
        name: "health route",
        status: "fail",
        detail: "expected a route on the Preview origin",
      };
    }
    const response = await options.fetchHealth(health.href, options.credentials.headers);
    return evaluateHealthResponse(healthPath, response.status, response.body);
  } catch (error) {
    return {
      name: `health route ${healthPath}`,
      status: "fail",
      detail: redactSecrets(
        `request failed: ${error instanceof Error ? error.message : String(error)}`,
        options.credentials.secrets,
      ),
    };
  }
}

/** Longest one page may take in total (both modes: visit, shell, contrast audit, screenshots). */
export const PAGE_TIMEOUT_MS = 90_000;

/** Longest the browser gets to put itself right after a page timed out. */
const RECOVER_TIMEOUT_MS = 10_000;

/** Rejects after `milliseconds` unless `work` settles first; the timer never outlives the race. */
async function raceDeadline<T>(
  work: Promise<T>,
  milliseconds: number,
): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), milliseconds);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

const TIMED_OUT = Symbol("timed out");

async function verifyPage(
  options: VerifyPreviewOptions,
  path: string,
  slug: string,
  shellChecks: CheckResult[] | undefined,
): Promise<PageVerification> {
  const { browser } = options;
  if (!browser) throw new Error("preview-verify: pages require a browser.");
  const timeoutMs = options.pageTimeoutMs ?? PAGE_TIMEOUT_MS;
  const consoleErrors = new Set<string>();
  const failedRequests = new Map<string, PageVerification["failedRequests"][number]>();
  const contrast: Record<ColorMode, readonly ContrastIssue[]> = { light: [], dark: [] };
  const screenshots: Screenshot[] = [];
  let status: number | undefined;
  let darkStatus: number | null = null;
  let step = "starting";
  let mode: ColorMode = "light";
  // Set when the deadline fires: the abandoned work stops at its next step and records nothing more.
  let abandoned = false;
  const live = () => !abandoned;
  const work = async (): Promise<void> => {
    for (const currentMode of COLOR_MODES) {
      mode = currentMode;
      step = "visit";
      const visit = await browser.visit(path, currentMode);
      if (!live()) return;
      if (currentMode === "light") status = visit.status;
      else darkStatus = visit.status ?? null;
      for (const error of visit.consoleErrors) consoleErrors.add(error);
      for (const request of visit.failedRequests)
        failedRequests.set(`${request.url} ${request.reason}`, request);
      if (currentMode === "light" && shellChecks?.length === 0) {
        step = "shell check";
        const shell = await browser.readShell();
        if (!live()) return;
        shellChecks.push(evaluateShell(shell));
      }
      step = "contrast audit";
      const issues = await browser.auditContrast();
      if (!live()) return;
      contrast[currentMode] = issues;
      for (const width of SCREENSHOT_WIDTHS) {
        step = `screenshot ${width}px`;
        const file = join("screenshots", `${slug}-${currentMode}-${width}.png`);
        await browser.screenshot(join(options.outDirectory, file), width);
        if (!live()) return;
        screenshots.push({ file, mode: currentMode, width });
      }
    }
  };
  const running = work();
  let timedOut: PageVerification["timedOut"];
  let failure: string | undefined;
  try {
    if ((await raceDeadline(running, timeoutMs)) === TIMED_OUT) {
      abandoned = true;
      // The stuck call may reject later; nobody is waiting for it.
      running.catch(() => {});
      timedOut = { mode, step, afterMs: timeoutMs };
      // Leave the stuck page behind so it cannot poison the next page.
      await raceDeadline(
        Promise.resolve().then(() => browser.recover?.()),
        RECOVER_TIMEOUT_MS,
      ).catch(() => {});
    }
  } catch (error) {
    // A browser call that throws fails this page only.
    failure = `page ${path} (${mode}) failed in ${step}: ${error instanceof Error ? error.message : String(error)}`;
  }
  if (failure !== undefined) consoleErrors.add(failure);
  return {
    path,
    status,
    darkStatus,
    consoleErrors: [...consoleErrors].map((error) =>
      redactSecrets(error, options.credentials.secrets),
    ),
    failedRequests: [...failedRequests.values()],
    contrastIssues: contrast,
    screenshots,
    ...(timedOut === undefined ? {} : { timedOut }),
  };
}

const SKIPPED_SHELL_CHECK_NAME = "signed-in shell renders";

/**
 * Verifies a Preview: the health route, the signed-in shell, then every page in light and dark
 * mode. Writes `report.json`, `report.md` and `screenshots/` to the output folder and returns
 * the report. A headless service gets the health check only; a static site (`kind: "site"`) skips
 * the health route and the shell and gets the page checks.
 */
export async function verifyPreview(options: VerifyPreviewOptions): Promise<VerificationReport> {
  mkdirSync(join(options.outDirectory, "screenshots"), { recursive: true });
  const checks: CheckResult[] = [];
  const pages: PageVerification[] = [];
  // A slug can be shared by distinct routes. pageSlug never emits two consecutive dashes.
  const counts = new Map<string, number>();
  function nextSlug(path: string): string {
    const slug = pageSlug(path);
    const count = (counts.get(slug) ?? 0) + 1;
    counts.set(slug, count);
    return count === 1 ? slug : `${slug}--${count}`;
  }
  if (options.kind === "site") {
    checks.push(
      {
        name: `health route ${options.healthPath ?? DEFAULT_HEALTH_PATH}`,
        status: "skipped",
        detail: "a static site has no health route",
      },
      {
        name: SKIPPED_SHELL_CHECK_NAME,
        status: "skipped",
        detail: "a static site has no signed-in shell",
      },
    );
    if (options.pagePaths.length === 0) {
      checks.push({ name: "site pages", status: "fail", detail: "no page was checked" });
    }
    for (const path of options.pagePaths)
      pages.push(await verifyPage(options, path, nextSlug(path), undefined));
  } else if (options.kind === "service") {
    checks.push(await checkHealth(options), {
      name: SKIPPED_SHELL_CHECK_NAME,
      status: "skipped",
      detail: "a headless service has no UI",
    });
  } else {
    checks.push(await checkHealth(options));
    const shellChecks: CheckResult[] = [];
    for (const path of options.pagePaths) {
      pages.push(await verifyPage(options, path, nextSlug(path), shellChecks));
    }
    checks.push(
      ...(shellChecks.length > 0
        ? shellChecks
        : [
            {
              name: SKIPPED_SHELL_CHECK_NAME,
              status: "fail" as const,
              detail: "no page was checked",
            },
          ]),
    );
  }
  const report = buildVerificationReport({
    app: options.app,
    previewUrl: options.previewUrl,
    generatedAt: options.now,
    checks,
    pages,
  });
  writeFileSync(join(options.outDirectory, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  writeFileSync(
    join(options.outDirectory, "report.md"),
    renderVerificationMarkdown(report, options.heading),
  );
  return report;
}
