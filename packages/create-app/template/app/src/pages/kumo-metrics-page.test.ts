import { ChartPalette } from "@cloudflare/kumo/components/chart";
import { palette } from "@secretcity/ui";
import { expect, test } from "vite-plus/test";
import { createMetricSeries } from "./kumo-metrics-page.tsx";

test("secretcity metrics use data slots 1 and 2, never a health colour or brand red", () => {
  for (const dark of [false, true]) {
    const colours = createMetricSeries("secretcity", dark).map(({ color }) => color);
    expect(colours).toEqual([palette.series(1, dark), palette.series(2, dark)]);
    expect(colours).not.toContain("#eb0a00");
  }
});

test("Kumo metrics retain Kumo's original chart palette", () => {
  const series = createMetricSeries("kumo", false);

  expect(series.map(({ color }) => color)).toEqual([
    ChartPalette.categorical(0, false),
    ChartPalette.semantic("Attention", false),
  ]);
});
