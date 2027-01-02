/// <reference types="node" />

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vite-plus/test";
import { findChromeExecutable } from "./find-chrome.ts";
import { launchPreviewBrowser, type PreviewBrowser } from "./preview-browser.ts";
import { runCommandLine } from "./preview-verify-cli.ts";

function chromeOrUndefined(): string | undefined {
  try {
    return findChromeExecutable({
      env: process.env,
      platform: process.platform,
      exists: existsSync,
    });
  } catch {
    return undefined;
  }
}

const chrome = chromeOrUndefined();

const SHELL_HTML = `<!doctype html><title>spa</title>
<button aria-label="Account menu for Test">Test</button>
<script>addEventListener("load", () => navigator.serviceWorker.register("/sw.js"));</script>`;

/** The finance PWA's shape: a worker that answers every navigation with the cached app shell. */
const SERVICE_WORKER_JS = `
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (event) => {
  if (event.request.mode === "navigate") event.respondWith(fetch("/"));
});`;

/** One eager image and one lazy image far below the fold (the kit's AssetIcon renders such images). */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const LAZY_IMAGE_HTML = `<!doctype html><title>lazy</title>
<img id="eager" alt="" width="16" height="16" src="data:image/png;base64,${PNG_BASE64}">
<div style="height: 6000px"></div>
<img id="lazy" alt="" width="16" height="16" loading="lazy" src="/lazy.png">`;

let probeStatus = 404;
let server: Server;
let previewUrl = "";
let browser: PreviewBrowser | undefined;

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === "/api/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end('{"status":"ok"}');
    } else if (request.url === "/_tahanan/health") {
      response.writeHead(probeStatus, { "cache-control": "no-store" });
      response.end(probeStatus === 200 ? "ok" : "unavailable");
    } else if (request.url === "/dock" || request.url === "/noisy") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><html data-theme="secretcity"><title>Probe</title>
        <button aria-label="Account menu for Test">Test</button>
        <script>
          fetch("/_tahanan/health");
          if (location.pathname === "/noisy") console.error("app error");
        </script></html>`);
    } else if (request.url === "/sw.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(SERVICE_WORKER_JS);
    } else if (request.url === "/lazy") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(LAZY_IMAGE_HTML);
    } else if (request.url === "/lazy.png") {
      response.writeHead(200, { "content-type": "image/png" });
      response.end(Buffer.from(PNG_BASE64, "base64"));
    } else if (request.url === "/broken") {
      response.writeHead(500, { "content-type": "text/html" });
      response.end("<h1>broken</h1>");
    } else {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(SHELL_HTML);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "localhost", resolve));
  previewUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
  if (chrome !== undefined) {
    browser = await launchPreviewBrowser({
      executablePath: chrome,
      previewUrl,
      credentials: { headers: {}, secrets: [] },
    });
  }
  // Chrome's first start on a shared CI runner can take longer than the 10 s default.
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}, 30_000);

test.skipIf(chrome === undefined)(
  "a deep link of an app whose service worker answers navigations still reports its HTTP status",
  async () => {
    const statuses: Array<number | undefined> = [];
    for (const path of ["/", "/holdings", "/allocations", "/holdings"]) {
      statuses.push((await browser?.visit(path, "light"))?.status);
    }
    expect(statuses).toEqual([200, 200, 200, 200]);
  },
  120_000,
);

test.skipIf(chrome === undefined)(
  "a non-2xx document is still reported after the service worker took over",
  async () => {
    await browser?.visit("/", "light");
    await browser?.visit("/holdings", "light");
    expect((await browser?.visit("/broken", "light"))?.status).toBe(500);
  },
  120_000,
);

test.skipIf(chrome === undefined)(
  "a lazy image below the fold does not hang the visit",
  async () => {
    // An undecodable lazy image used to hold the visit until puppeteer's 180 s protocol timeout, so
    // race it against a bound far below that and fail within seconds.
    const hung = Symbol("hung");
    const outcome = await Promise.race([
      browser?.visit("/lazy", "dark"),
      new Promise<symbol>((resolve) => setTimeout(() => resolve(hung), 15_000)),
    ]);
    expect(outcome).not.toBe(hung);
    expect(outcome).toMatchObject({ status: 200, consoleErrors: [] });
  },
  30_000,
);

test.skipIf(chrome === undefined)(
  "the CLI accepts the unbound 404 only with explicit opt-in",
  async () => {
    if (!chrome || !browser) throw new Error("Chrome did not start");
    const strict = await browser.visit("/dock", "light");
    expect(strict.failedRequests).toContainEqual(
      expect.objectContaining({ url: `${previewUrl}/_tahanan/health`, status: 404 }),
    );
    const out = mkdtempSync(join(tmpdir(), "preview-probe-"));
    try {
      const code = await runCommandLine(
        [
          "--url",
          previewUrl,
          "--app-dir",
          out,
          "--pages",
          "/dock",
          "--out",
          out,
          "--expect-unbound-tahanan",
          "--json",
        ],
        out,
        { CHROME_PATH: chrome },
      );
      expect(code).toBe(0);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  },
  120_000,
);

test.skipIf(chrome === undefined)(
  "a healthy dock passes, a 503 and an unrelated console error remain visible",
  async () => {
    if (!chrome) throw new Error("Chrome did not start");
    const optedIn = await launchPreviewBrowser({
      executablePath: chrome,
      previewUrl,
      credentials: { headers: {}, secrets: [] },
      expectUnboundTahanan: true,
    });
    try {
      probeStatus = 200;
      const healthy = await optedIn.visit("/dock", "light");
      expect(healthy.failedRequests).toEqual([]);
      expect(healthy.consoleErrors).toEqual([]);
      probeStatus = 503;
      const broken = await optedIn.visit("/dock", "dark");
      expect(broken.failedRequests).toContainEqual(
        expect.objectContaining({ url: `${previewUrl}/_tahanan/health`, status: 503 }),
      );
      probeStatus = 404;
      const noisy = await optedIn.visit("/noisy", "dark");
      expect(noisy.failedRequests).toEqual([]);
      expect(noisy.consoleErrors).toEqual(["app error"]);
    } finally {
      probeStatus = 404;
      await optedIn.close();
    }
  },
  120_000,
);

test.skipIf(chrome === undefined)(
  "each mode and fragment visit gets a document response",
  async () => {
    const statuses = [];
    for (const path of ["/article#start", "/article#end"]) {
      for (const mode of ["light", "dark"] as const) {
        const visit = await browser?.visit(path, mode);
        statuses.push(visit?.status);
        expect(visit?.finalUrl).toBe(previewUrl + path);
      }
    }
    expect(statuses).toEqual([200, 200, 200, 200]);
  },
  120_000,
);
