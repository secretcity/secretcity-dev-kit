import { useEffect, useRef, useState, type ComponentProps } from "react";
import { LineChart } from "echarts/charts";
import {
  BrushComponent,
  GridComponent,
  TooltipComponent,
  ToolboxComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { CanvasRenderer } from "echarts/renderers";
import { ChartPalette, TimeseriesChart } from "@cloudflare/kumo/components/chart";
import { Grid, GridItem } from "@cloudflare/kumo/components/grid";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Meter } from "@cloudflare/kumo/components/meter";
import { CodeBlock, palette, KindBadge } from "@secretcity/ui";
import type { AppColorMode, AppThemePreset } from "../lib/app-settings.ts";

echarts.use([
  LineChart,
  GridComponent,
  TooltipComponent,
  BrushComponent,
  ToolboxComponent,
  CanvasRenderer,
]);

type Timeseries = ComponentProps<typeof TimeseriesChart>["data"][number];

const CHART_NAME =
  "Line chart: requests and errors per hour over the last eight hours (illustrative)";

const requestSamples = [32_000, 36_000, 31_000, 45_000, 42_000, 51_000, 48_000, 58_000];
const errorSamples = [420, 390, 510, 470, 610, 520, 490, 560];

/**
 * Creates the sample series. The secretcity theme takes the design system's data palette: requests
 * are categorical slot 1 and errors slot 2: the health colours are never a series.
 * The Kumo theme keeps Kumo's own chart palette.
 */
export function createMetricSeries(themePreset: AppThemePreset, isDarkMode: boolean): Timeseries[] {
  const now = Date.now();
  const hour = 60 * 60 * 1_000;
  const toPoints = (values: readonly number[]): [number, number][] =>
    values.map((value, index) => [now - (values.length - index - 1) * hour, value]);
  const usesBrandTheme = themePreset === "secretcity";

  return [
    {
      name: "Requests",
      data: toPoints(requestSamples),
      color: usesBrandTheme
        ? palette.series(1, isDarkMode)
        : ChartPalette.categorical(0, isDarkMode),
    },
    {
      name: "Errors",
      data: toPoints(errorSamples),
      color: usesBrandTheme
        ? palette.series(2, isDarkMode)
        : ChartPalette.semantic("Attention", isDarkMode),
    },
  ];
}

/** Demonstrates Kumo metric cards, quota meters, and time-series charts. */
export function KumoMetricsPage({
  colorMode,
  themePreset,
}: {
  readonly colorMode: AppColorMode;
  readonly themePreset: AppThemePreset;
}) {
  const [systemDark, setSystemDark] = useState(
    () =>
      typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches,
  );

  useEffect(() => {
    if (colorMode !== "system") return;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const updateSystemMode = () => setSystemDark(mediaQuery.matches);
    updateSystemMode();
    mediaQuery.addEventListener("change", updateSystemMode);
    return () => mediaQuery.removeEventListener("change", updateSystemMode);
  }, [colorMode]);

  const chartRef = useRef<HTMLDivElement>(null);
  // Kumo's chart draws a focusable role="img" box with no name: give it one.
  useEffect(() => {
    chartRef.current
      ?.querySelector<HTMLElement>('[role="img"]')
      ?.setAttribute("aria-label", CHART_NAME);
  });

  const isDarkMode = colorMode === "dark" || (colorMode === "system" && systemDark);
  const chartData = createMetricSeries(themePreset, isDarkMode);

  return (
    <section aria-labelledby="kumo-metrics" className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h2 className="text-h2 text-ink" id="kumo-metrics">
          Graphics and metrics
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-ink-muted">
          Use metric cards for key values, Meter for known quotas, and TimeseriesChart for trends.
          These values are illustrative only and are not connected to production telemetry.
        </p>
      </div>

      <Grid variant="3up" gap="sm">
        <GridItem>
          <LayerCard className="flex h-full flex-col gap-3 p-5">
            <p className="text-sm text-ink-muted">Requests today</p>
            <div className="flex items-baseline gap-2">
              <strong className="text-3xl font-semibold text-ink">64.2K</strong>
              <span className="text-small text-data-good-text">▲ 8.4%</span>
            </div>
            <p className="mt-auto text-xs text-ink-muted">Compared with the previous day</p>
          </LayerCard>
        </GridItem>
        <GridItem>
          <LayerCard className="flex h-full flex-col gap-3 p-5">
            <p className="text-sm text-ink-muted">Successful requests</p>
            <div className="flex items-baseline gap-2">
              <strong className="text-3xl font-semibold text-ink">99.1%</strong>
              <KindBadge>7 day avg</KindBadge>
            </div>
            <p className="mt-auto text-xs text-ink-muted">Illustrative service-level measure</p>
          </LayerCard>
        </GridItem>
        <GridItem>
          <LayerCard className="flex h-full flex-col gap-3 p-5">
            <p className="text-sm text-ink-muted">Storage quota</p>
            <strong className="text-3xl font-semibold text-ink">74%</strong>
            <Meter label="Quota used" value={74} max={100} customValue="74 / 100 GB" />
          </LayerCard>
        </GridItem>
      </Grid>

      <LayerCard className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-ink">Request volume</h3>
            <p className="text-sm text-ink-muted">
              Illustrative hourly traffic with an error series.
            </p>
          </div>
          <KindBadge>Last 8 hours</KindBadge>
        </div>
        <div ref={chartRef}>
          <TimeseriesChart
            echarts={echarts}
            data={chartData}
            height={320}
            isDarkMode={isDarkMode}
            xAxisName="Time"
            xAxisTickFormat={(timestamp) =>
              new Date(timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
            }
            yAxisName="Requests"
            tooltipFooter="Illustrative Kumo metrics sample"
            ariaDescription="Illustrative requests and errors over the last eight hours."
          />
        </div>
      </LayerCard>

      <div className="flex flex-col gap-3">
        <h3 className="font-semibold text-ink">Chart setup</h3>
        <p className="text-sm leading-6 text-ink-muted">
          Kumo charts accept an ECharts core instance so the app can register and bundle only the
          chart modules it uses. The Kumo theme uses `ChartPalette`. The secretcity theme uses the
          design system's data palette from `palette` in `@secretcity/ui`: categorical slots in a
          fixed order. Health colours are never a series, and neither is the brand red.
        </p>
        <CodeBlock
          code={`echarts.use([LineChart, GridComponent, TooltipComponent, CanvasRenderer]);

<TimeseriesChart
  echarts={echarts}
  data={series}
  isDarkMode={isDarkMode}
/>`}
          label="chart setup"
          language="tsx"
        />
      </div>
    </section>
  );
}
