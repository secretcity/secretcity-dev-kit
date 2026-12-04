import { ChartPalette } from "@cloudflare/kumo/components/chart";
import { palette } from "@secretcity/ui";
import { expect, test } from "vite-plus/test";
import { createMetricSeries } from "./kumo-metrics-page.tsx";

test("secretcity metrics use data slot 1 and the critical status colour, never brand red", () => {
  for (const dark of [false, true]) {
    const colours = createMetricSeries("secretcity", dark).map(({ color }) => color);
    expect(colours).toEqual([palette.series(1, dark), palette.critical(dark)]);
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
