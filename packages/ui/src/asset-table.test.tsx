import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { AssetTable, type AssetTableRow } from "./asset-table.tsx";
import { HEALTH_VALUES } from "./badges.tsx";
import { Time } from "./time.tsx";
import { Value } from "./value.tsx";

const NOW = "2026-11-13T03:18:05Z";

const rows: readonly AssetTableRow[] = HEALTH_VALUES.map((health, index) => ({
  id: `row-${health}`,
  health,
  asset: { name: `asset-${index}`, kindLabel: "node" },
  ...(health === "down" ? { severity: "P2" as const } : {}),
  values: { latency: <Value unit="ms" value={41 + index} /> },
  time: <Time at="2026-11-13T03:15:00Z" now={NOW} />,
}));

function draw() {
  return renderToStaticMarkup(
    <AssetTable
      caption="Service checks"
      columns={[{ key: "latency", label: "Latency" }]}
      rows={rows}
      timeLabel="Checked"
    />,
  );
}

const cellsOf = (rowHtml: string) =>
  [...rowHtml.matchAll(/<(?:td|th) class="([^"]*)" data-asset-cell="([^"]*)"/g)].map(
    ([, className, cell]) => `${cell}:${className}`,
  );

test("an asset table is one table: a grid of columns, not rows laid out one by one", () => {
  const html = draw();
  expect(html.match(/<table /g)).toHaveLength(1);
  expect(html).toContain('<table class="data-table asset-table" data-asset-table="">');
  expect(html).toContain('<caption class="sr-only">Service checks</caption>');
  expect(html).not.toMatch(/<tr[^>]*class="[^"]*flex/);
});

test("every row has the same cells in the same order, whatever its badge says", () => {
  const html = draw();
  const bodyRows = html.slice(html.indexOf("<tbody>")).split("<tr ").slice(1);
  expect(bodyRows).toHaveLength(HEALTH_VALUES.length);
  const expected = [
    "health:asset-table-health",
    "asset:asset-table-asset",
    "value:asset-table-value",
    "time:asset-table-time",
  ];
  for (const row of bodyRows) expect(cellsOf(row)).toEqual(expected);
});

test("the row order is health, the asset, severity, then values and time", () => {
  const html = draw();
  const down = html.slice(html.indexOf('data-asset-row="row-down"'));
  const order = ["Down<", ">asset-2<", ">P2<", ">43<", "min ago<"].map((text) =>
    down.indexOf(text),
  );
  expect(order.every((position) => position >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // Severity sits in the asset's cell, directly after the name, not in a column of its own.
  const assetCell = down.slice(down.indexOf('data-asset-cell="asset"'), down.indexOf("</th>"));
  expect(assetCell).toContain(">P2<");
});

test("the column headings follow the same order, and can be kept for assistive technology only", () => {
  const html = draw();
  const headings = [...html.matchAll(/<th class="[^"]*" scope="col">([^<]*)<\/th>/g)].map(
    (match) => match[1],
  );
  expect(headings).toEqual(["Health", "Asset", "Latency", "Checked"]);
  const hidden = renderToStaticMarkup(
    <AssetTable caption="Service checks" hideHeader={true} rows={rows} />,
  );
  expect(hidden).toContain('<thead class="sr-only">');
  expect(hidden).not.toContain("asset-table-time");
});
