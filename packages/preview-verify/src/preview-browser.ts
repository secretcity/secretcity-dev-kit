import { readFileSync } from "node:fs";
import puppeteer, { type Browser, type Page } from "puppeteer-core";
import type { AccessCredentials } from "./access-credentials.ts";
import {
  parseContrastAuditResult,
  toFailedRequest,
  unboundTahananProbe,
  type ObservedRequest,
  type ShellSnapshot,
} from "./page-checks.ts";
import { settlePage, SIGNED_IN_SHELL_SELECTOR } from "./page-settle.ts";
import type { ColorMode, ContrastIssue, FailedRequest } from "./verification-report.ts";

const CONTRAST_AUDIT_SOURCE = readFileSync(
  new URL("./contrast-audit-in-page.js", import.meta.url),
  "utf8",
);

const NAVIGATION_TIMEOUT_MS = 45_000;

/** One visit of a page in one colour mode. */
export interface PageVisit {
  /** HTTP status of the navigation, or `undefined` when it never completed. */
  readonly status: number | undefined;
  readonly consoleErrors: readonly string[];
  readonly failedRequests: readonly FailedRequest[];
  /** Where the browser ended up, to notice a redirect to the Access sign-in. */
  readonly finalUrl: string;
}

/** A Chrome session that signs in to the Preview's origin with the verifier's service token. */
export interface PreviewBrowser {
  /** Navigates to a path in a colour mode and waits for the page to settle. */
  visit(path: string, mode: ColorMode): Promise<PageVisit>;
  /** Reads the shell of the page last visited. */
  readShell(): Promise<ShellSnapshot>;
  /** Runs the in-page contrast audit on the page last visited at the desktop width. */
  auditContrast(): Promise<readonly ContrastIssue[]>;
  /** Saves a full-page screenshot of the page last visited at a viewport width. */
  screenshot(file: string, width: number): Promise<void>;
  /** Drops the current page, which may be stuck, and opens a fresh one for the next page. */
  recover?(): Promise<void>;
  close(): Promise<void>;
}

/** The contrast scroll walks at most this far down, so a page that keeps growing cannot hold it. */
export const CONTRAST_SCROLL_MAX_PX = 40_000;

const VIEWPORT_HEIGHT: Readonly<Record<number, number>> = { 1280: 900, 390: 844 };

/** The longest `applyMode` waits for images to decode. */
const DECODE_CAP_MS = 2_000;

async function sleep(milliseconds: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function applyMode(page: Page, mode: ColorMode): Promise<void> {
  // Switching the mode can reveal images that were hidden while the page loaded (an app tile has a
  // light and a dark variant, one hidden by CSS). A hidden image is not decoded, so a screenshot
  // taken straight after the switch shows a blank box: decode every image before returning. A lazy
  // image that has not started loading (below the fold) never settles `decode()`, so it is skipped,
  // and the whole wait is capped so no other image can hold the visit either.
  await page.evaluate(
    async (value: string, capMilliseconds: number) => {
      document.documentElement.dataset.mode = value;
      document.documentElement.style.colorScheme = value;
      const decodable = [...document.images].filter(
        (image) => image.complete || image.loading !== "lazy",
      );
      await Promise.race([
        Promise.all(decodable.map((image) => image.decode().catch(() => undefined))),
        new Promise((resolve) => setTimeout(resolve, capMilliseconds)),
      ]);
    },
    mode,
    DECODE_CAP_MS,
  );
  await nextFrames(page);
}

/**
 * Waits for two animation frames. With the service worker bypassed (below), headless Chrome does
 * not repaint a newly decoded image until a frame is requested, so a capture shows its box empty
 * (seen on travel's app tile, 2026-11-09); two frames make sure the decoded image is painted.
 */
async function nextFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );
}

/**
 * Launches headless Chrome. The Access headers go to the Preview's own origin only (request
 * interception), never to a third party the page might load.
 */
export async function launchPreviewBrowser(options: {
  readonly executablePath: string;
  readonly previewUrl: string;
  readonly credentials: AccessCredentials;
  readonly expectUnboundTahanan?: boolean;
}): Promise<PreviewBrowser> {
  const { executablePath, previewUrl, credentials } = options;
  const previewOrigin = new URL(previewUrl).origin;
  const browser: Browser = await puppeteer.launch({
    executablePath,
    headless: true,
    // GitHub's Ubuntu runners block the user namespaces Chrome's sandbox needs, so Chrome cannot
    // start there with it. CI runs only the kit's own test pages; local runs keep the sandbox.
    args: [
      "--hide-scrollbars",
      ...(process.platform === "linux" && process.env["CI"] ? ["--no-sandbox"] : []),
    ],
  });
  let consoleErrors = new Set<string>();
  let observed: ObservedRequest[] = [];
  let probe: ReturnType<typeof unboundTahananProbe> | undefined;
  async function openPage(): Promise<Page> {
    const nextPage = await browser.newPage();
    // An installable app (finance's PWA) registers a service worker on the first page load and the
    // worker then answers every later navigation. Puppeteer's interception never sees such a
    // navigation, so `goto` resolves `null` and a page that rendered fully reads "navigation did not
    // complete". Bypassing the worker also verifies the deployed Preview, not the worker's cache,
    // and sends the Access headers on every document request.
    await nextPage.setBypassServiceWorker(true);
    await nextPage.setRequestInterception(true);
    nextPage.on("request", (request) => {
      if (new URL(request.url()).origin === previewOrigin) {
        void request.continue({ headers: { ...request.headers(), ...credentials.headers } });
      } else {
        void request.continue();
      }
    });

    nextPage.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = message.text();
      if (!probe?.deferDiagnostic(message.location().url, text, message.args().length)) {
        consoleErrors.add(text);
      }
    });
    nextPage.on("pageerror", (error) => {
      consoleErrors.add(error instanceof Error ? error.message : String(error));
    });
    nextPage.on("response", (response) => {
      const request = response.request();
      const url = response.url();
      const status = response.status();
      if (
        probe?.accepts({
          url,
          status,
          method: request.method(),
          resourceType: request.resourceType(),
          redirected: request.redirectChain().length > 0,
        })
      ) {
        return;
      }
      observed.push({ url, status, failureText: "" });
    });
    nextPage.on("requestfailed", (request) => {
      observed.push({
        url: request.url(),
        status: undefined,
        failureText: request.failure()?.errorText ?? "request failed",
      });
    });

    return nextPage;
  }
  let page = await openPage();

  return {
    async visit(path, mode) {
      // A fragment change within the current document returns no HTTP response. Leave the
      // previous page before changing its theme or collecting events for the next visit.
      if (page.url() !== "about:blank") {
        await page.goto("about:blank", { timeout: NAVIGATION_TIMEOUT_MS });
      }
      consoleErrors = new Set();
      observed = [];
      probe = options.expectUnboundTahanan ? unboundTahananProbe(previewUrl) : undefined;
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: mode }]);
      await page.setViewport({ width: 1280, height: VIEWPORT_HEIGHT[1280] ?? 900 });
      let status: number | undefined;
      try {
        const response = await page.goto(new URL(path, previewUrl).href, {
          // `networkidle0` never fires while an agent dock holds a WebSocket/SSE open.
          waitUntil: "load",
          timeout: NAVIGATION_TIMEOUT_MS,
        });
        status = response?.status();
        await settlePage(page);
        await applyMode(page, mode);
      } catch (error) {
        consoleErrors.add(
          `navigation failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      for (const diagnostic of probe?.unmatched() ?? []) consoleErrors.add(diagnostic);
      const finalUrl = page.url();
      const failed = observed.flatMap((request) => toFailedRequest(request, previewUrl) ?? []);
      if (
        finalUrl !== "" &&
        !finalUrl.startsWith("about:") &&
        new URL(finalUrl).origin !== previewOrigin
      ) {
        failed.push({
          url: finalUrl,
          status: undefined,
          reason: "redirected away from the Preview (the Access sign-in page?)",
        });
      }
      return { status, consoleErrors: [...consoleErrors], failedRequests: failed, finalUrl };
    },
    async readShell() {
      return page.evaluate(
        (shellSelector: string) => ({
          theme: document.documentElement.getAttribute("data-theme"),
          currentUserMenu: document.querySelector(shellSelector) !== null,
          title: document.title,
        }),
        SIGNED_IN_SHELL_SELECTOR,
      );
    },
    async auditContrast() {
      await page.evaluate(async (maxScroll: number) => {
        for (let y = 0; y < Math.min(document.body.scrollHeight, maxScroll); y += 800) {
          scrollTo(0, y);
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
        scrollTo(0, 0);
      }, CONTRAST_SCROLL_MAX_PX);
      await sleep(600);
      return parseContrastAuditResult(await page.evaluate(CONTRAST_AUDIT_SOURCE));
    },
    async screenshot(file, width) {
      await page.setViewport({ width, height: VIEWPORT_HEIGHT[width] ?? 900 });
      await sleep(400);
      await nextFrames(page);
      await page.screenshot({ path: file as `${string}.png`, fullPage: true });
    },
    async recover() {
      const stuck = page;
      page = await openPage();
      // Closing a page that is stuck can itself hang; do not wait for it.
      void stuck.close().catch(() => {});
    },
    async close() {
      await browser.close();
    },
  };
}
