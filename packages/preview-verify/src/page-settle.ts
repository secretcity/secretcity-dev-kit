import type { Page } from "puppeteer-core";

/** The signed-in shell: the enabled current-user menu button the baseline renders. */
export const SIGNED_IN_SHELL_SELECTOR = 'button[aria-label^="Account menu for "]:not([disabled])';

/** How long to wait for the signed-in shell after `load` before reporting the page as it is. */
export const SHELL_WAIT_MS = 10_000;

/** The network must stay quiet this long for the page to count as settled. */
export const SETTLE_IDLE_MS = 500;

/** The most time spent settling; a live agent dock (SSE) never goes fully quiet. */
export const SETTLE_CAP_MS = 4_000;

/** Long-lived connections (an SSE stream, a poll) that do not hold the page unsettled. */
export const SETTLE_TOLERATED_CONNECTIONS = 2;

/** The subset of a puppeteer `Page` that settling uses; lets tests pass a fake. */
export type SettlePage = Pick<Page, "waitForSelector" | "waitForNetworkIdle">;

/**
 * Waits for a loaded page to be ready to inspect: the signed-in shell is in the DOM, then the
 * network is quiet apart from long-lived connections, capped at {@link SETTLE_CAP_MS}.
 *
 * Both waits are bounded and a timeout is not an error: a signed-out page has no shell and a
 * page with a live agent dock never idles, yet both are still worth screenshotting. Real
 * failures (HTTP errors, console errors, a redirect to Access) are recorded by the listeners
 * on the page, not by waiting.
 */
export async function settlePage(page: SettlePage): Promise<void> {
  await page.waitForSelector(SIGNED_IN_SHELL_SELECTOR, { timeout: SHELL_WAIT_MS }).catch(() => {});
  await page
    .waitForNetworkIdle({
      idleTime: SETTLE_IDLE_MS,
      timeout: SETTLE_CAP_MS,
      concurrency: SETTLE_TOLERATED_CONNECTIONS,
    })
    .catch(() => {});
}
