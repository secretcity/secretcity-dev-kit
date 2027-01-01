/// <reference types="node" />

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import puppeteer from "puppeteer-core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { AssetTable, type AssetTableRow } from "./asset-table.tsx";
import { HEALTH_VALUES } from "./badges.tsx";
import { Time } from "./time.tsx";
import { Value } from "./value.tsx";

/**
 * A layout test in a real browser: it draws an `AssetTable` with the package's own stylesheets and
 * measures where things land. It needs a local Chrome (`CHROME_PATH`, or the usual install paths)
 * and is skipped where there is none; `asset-table.test.tsx` holds the structure everywhere.
 */
const CHROME_CANDIDATES: Readonly<Record<string, readonly string[]>> = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
  ],
  linux: [
    "/usr/bin/google-chrome",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ],
};
const chrome =
  process.env.CHROME_PATH?.trim() ||
  (CHROME_CANDIDATES[process.platform] ?? []).find((path) => existsSync(path));

const NOW = "2026-11-13T03:18:05Z";
const rows: readonly AssetTableRow[] = HEALTH_VALUES.map((health, index) => ({
  id: health,
  health,
  asset: { name: ["Office tunnel", "usw-pro-24", "paris-new", "ci-runner-3"][index] ?? health },
  ...(health === "down" ? { severity: "P2" as const } : {}),
  values: { latency: <Value unit="ms" value={[41, 1204, 9, 88][index]} /> },
  time: <Time at={`2026-11-13T0${index}:15:00Z`} now={NOW} />,
}));

const stylesheet = (name: string) => readFileSync(new URL(name, import.meta.url), "utf8");

/**
 * The page: the real markup with the package's real token and component stylesheets. Kumo's badge
 * and the few Tailwind utilities the cells use are compiled by the app, so their box is written
 * out here at the size Kumo gives it (12px text at weight 600, 8px side padding, a 7px dot and a
 * 6px gap).
 */
function harness(table: string): string {
  return `<!doctype html>
<html data-theme="secretcity" data-mode="light">
<head><meta charset="utf-8">
<style>${stylesheet("./tokens.css")}</style>
<style>${stylesheet("./secretcity-components.css")}</style>
<style>
  body { margin: 0; padding: 24px; width: 720px; background: var(--bg); color: var(--ink);
    font: 14px/22px Inter, system-ui, sans-serif; }
  .card { padding: 0; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  [data-kumo-component="Badge"] { display: inline-flex; align-items: center; gap: 6px;
    padding: 2px 8px; border-radius: 999px; font: 600 12px/16px Inter, system-ui, sans-serif;
    white-space: nowrap; }
  [data-kumo-component="Badge"] > span[aria-hidden="true"] { width: 7px; height: 7px;
    border-radius: 999px; background: currentColor; flex: none; }
  [data-standard-form="asset-ref"] { display: inline-flex; align-items: center; gap: 6px;
    font-weight: 700; }
  .flex-rows tr { display: flex; align-items: center; gap: 8px; }
  .flex-rows td, .flex-rows th { width: auto !important; min-width: 0 !important;
    max-width: none !important; }
</style></head>
<body>
  <div class="card" id="table">${table}</div>
  <div class="card flex-rows" id="by-hand">${table}</div>
</body></html>`;
}

interface Measured {
  readonly assetLefts: readonly number[];
  readonly healthOffCentre: readonly number[];
  readonly badgeWidths: readonly number[];
  readonly healthColumnWidth: number;
  readonly valueRights: readonly number[];
  readonly timeRights: readonly number[];
  readonly ground: string;
}

test.skipIf(chrome === undefined)(
  "asset references share one left edge across rows with different badges, in light and dark",
  async () => {
    const directory = mkdtempSync(join(tmpdir(), "asset-table-layout-"));
    const page = join(directory, "asset-table.html");
    writeFileSync(
      page,
      harness(
        renderToStaticMarkup(
          <AssetTable
            caption="Service checks"
            columns={[{ key: "latency", label: "Latency" }]}
            rows={rows}
            timeLabel="Checked"
          />,
        ),
      ),
    );
    const browser = await puppeteer.launch({
      executablePath: chrome ?? "",
      headless: true,
      args: process.platform === "linux" && process.env["CI"] ? ["--no-sandbox"] : [],
    });
    try {
      const tab = await browser.newPage();
      await tab.setViewport({ width: 800, height: 600 });
      await tab.goto(pathToFileURL(page).href);
      const measure = (rootId: string) =>
        tab.evaluate((id): Measured => {
          const root = document.getElementById(id);
          if (!root) throw new Error(`no #${id}`);
          const rectsOf = (selector: string) =>
            [...root.querySelectorAll(`tbody ${selector}`)].map((element) =>
              element.getBoundingClientRect(),
            );
          const healthCells = rectsOf('[data-asset-cell="health"]');
          const badges = rectsOf('[data-asset-cell="health"] [data-kumo-component="Badge"]');
          const firstHealth = root.querySelector('tbody [data-asset-cell="health"]');
          return {
            assetLefts: rectsOf('[data-standard-form="asset-ref"]').map((rect) => rect.left),
            healthOffCentre: badges.map((badge, index) => {
              const cell = healthCells[index];
              return cell
                ? badge.left + badge.width / 2 - (cell.left + cell.width / 2)
                : Number.NaN;
            }),
            badgeWidths: badges.map((badge) => badge.width),
            healthColumnWidth: firstHealth
              ? Number.parseFloat(getComputedStyle(firstHealth).width)
              : 0,
            valueRights: rectsOf('[data-asset-cell="value"] [data-standard-form="value"]').map(
              (rect) => rect.right,
            ),
            timeRights: rectsOf('[data-asset-cell="time"] [data-standard-form="time"]').map(
              (rect) => rect.right,
            ),
            ground: getComputedStyle(document.body).backgroundColor,
          };
        }, rootId);
      const spread = (values: readonly number[]) => Math.max(...values) - Math.min(...values);

      const grounds: string[] = [];
      for (const mode of ["light", "dark"] as const) {
        await tab.evaluate((next) => {
          document.documentElement.dataset.mode = next;
        }, mode);
        const table = await measure("table");
        grounds.push(table.ground);
        expect(table.assetLefts, mode).toHaveLength(HEALTH_VALUES.length);
        // The rows carry four different badges of four different widths...
        expect(spread(table.badgeWidths), `${mode}: badge widths differ`).toBeGreaterThan(8);
        // ...yet every asset reference starts at the same point,
        expect(spread(table.assetLefts), `${mode}: asset left edges`).toBeLessThan(0.5);
        // each badge is centred in the health column,
        for (const offset of table.healthOffCentre) {
          expect(Math.abs(offset), `${mode}: badge off centre`).toBeLessThan(0.75);
        }
        // the widest badge fits the column,
        expect(Math.max(...table.badgeWidths), `${mode}: widest badge`).toBeLessThanOrEqual(
          table.healthColumnWidth,
        );
        expect(table.healthColumnWidth).toBe(96);
        // and values and times end on one right edge each.
        expect(spread(table.valueRights), `${mode}: value right edges`).toBeLessThan(0.5);
        expect(spread(table.timeRights), `${mode}: time right edges`).toBeLessThan(0.5);

        // The control: the same rows laid out by hand as flex rows do jog, and this test sees it.
        const byHand = await measure("by-hand");
        expect(spread(byHand.assetLefts), `${mode}: flex rows jog`).toBeGreaterThan(8);
      }
      // Both modes were really drawn: the ground changed.
      expect(new Set(grounds).size).toBe(2);
    } finally {
      await browser.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
  60_000,
);
