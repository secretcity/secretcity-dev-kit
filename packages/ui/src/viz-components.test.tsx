import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { seriesColour, SINGLE_SERIES_COLOUR } from "./chart-series.ts";
import { Breadcrumbs, DocsLayout, SiteFrame } from "./site-frame.tsx";
import {
  BarChart,
  DonutChart,
  LineChart,
  meterState,
  RankedBars,
  Sparkline,
  SplitBar,
  UsageMeter,
} from "./viz-charts.tsx";
import { IntakeRing, StationChain, WorldMap } from "./viz-map.tsx";
import {
  HeatGrid,
  NeedsYouStrip,
  PostureBanner,
  rampStep,
  StatTile,
  StatusLines,
  StatusStrip,
  Stepper,
  Timeline,
} from "./viz-status.tsx";

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const LABELS = ["00:00", "01:00", "02:00", "03:00"];

/** Every pattern drawn once, for the checks that hold across all of them. */
const EVERY_PATTERN = html(
  <div>
    <Sparkline label="Trend" points={[1, 3, 2, 4]} />
    <StatTile
      delta={{ direction: "up", text: "4%" }}
      label="Requests"
      trend={[1, 2, 3]}
      value="12.9k"
    />
    <PostureBanner title="Slow" tone="warn" />
    <LineChart
      label="Line"
      labels={LABELS}
      series={[{ name: "A", colour: SINGLE_SERIES_COLOUR, values: [1, 2, 3, 4] }]}
      target={{ value: 3, label: "Target 3" }}
    />
    <BarChart
      columns={[
        [1, 2],
        [2, 1],
        [3, 1],
        [1, 1],
      ]}
      label="Bars"
      labels={LABELS}
      series={[
        { name: "A", colour: seriesColour(0) },
        { name: "B", colour: seriesColour(1) },
      ]}
    />
    <RankedBars
      rows={[
        { name: "A", value: 2 },
        { name: "B", value: 5 },
      ]}
    />
    <DonutChart
      caption="requests"
      slices={[
        { name: "A", value: 3, colour: seriesColour(0) },
        { name: "Other", value: 1, colour: "var(--data-other)" },
      ]}
      total="4"
    />
    <UsageMeter label="Storage" value={46} />
    <SplitBar
      parts={[
        { name: "Completed", value: 98, colour: "var(--data-good)" },
        { name: "Failed", value: 2, colour: "var(--data-critical)" },
      ]}
    />
    <StatusStrip labels={LABELS} states={["good", "warn", "crit", "none"]} />
    <HeatGrid
      axis={["00:00", "03:00"]}
      columns={LABELS}
      rows={[{ name: "Mon", values: [0, 1, 5, 10] }]}
    />
    <StatusLines
      labels={LABELS}
      rows={[
        {
          name: "Service A",
          detail: "Reads",
          state: "good",
          history: ["good", "good", "warn", "good"],
        },
      ]}
    />
    <Timeline entries={[{ at: "09:41", kind: "change", what: "Rolled out" }]} />
    <Stepper current={1} steps={["Planned", "Built", "Done"]} />
    <WorldMap
      hub={{ name: "Hub", lat: 44, lon: 52, detail: "All flows" }}
      places={[{ name: "Region east", lat: 36, lon: 128, state: "warn", rate: "2.7k/s" }]}
    />
    <StationChain
      stations={[{ icon: null, name: "Intake", role: "Sorts", figure: "99%", state: "good" }]}
    />
    <IntakeRing aside={0.007} caption="items" figure="1.42M" shareText="99.3% accepted" />
  </div>,
);

test("no pattern draws in the theme red: it is kept for needs you", () => {
  expect(EVERY_PATTERN).not.toMatch(/var\(--red|bg-brand|text-brand|red-text|red-wash/);
});

test("no pattern writes a colour literal: every colour is a token", () => {
  expect(EVERY_PATTERN).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
});

test("the pattern stylesheet holds no colour literal and never the theme red", () => {
  const css = readFileSync(new URL("./secretcity-viz.css", import.meta.url), "utf8");
  expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i);
  expect(css).not.toMatch(/var\(--red/);
});

test("a tile waiting for its first reading is drawn whole and muted, with what it waits for", () => {
  const markup = html(
    <StatTile inactive="Lights up when the queue reports." label="Queue depth" />,
  );
  expect(markup).toContain("sc-inactive");
  expect(markup).toContain("Waits for its first reading");
  expect(markup).toContain("Lights up when the queue reports.");
});

test("a tile's delta is muted unless it is marked good or bad", () => {
  expect(html(<StatTile delta={{ direction: "up", text: "4%" }} label="A" value="1" />)).toContain(
    "sc-d-flat",
  );
  expect(
    html(
      <StatTile delta={{ direction: "down", text: "faster", good: true }} label="A" value="1" />,
    ),
  ).toContain("sc-d-good");
  expect(
    html(<StatTile delta={{ direction: "up", text: "worse", good: false }} label="A" value="1" />),
  ).toContain("sc-d-bad");
});

test("a line chart writes its target and legend, and every point has a popover", () => {
  const markup = html(
    <LineChart
      label="p95"
      labels={LABELS}
      series={[{ name: "p95", colour: SINGLE_SERIES_COLOUR, values: [1, 2, 3, 4] }]}
      target={{ value: 3, label: "Target 3 ms" }}
      tip={(index) => [`*${index}*`]}
    />,
  );
  expect(markup).toContain('aria-label="p95"');
  expect(markup.match(/Target 3 ms/g)).toHaveLength(2);
  expect(markup.match(/data-tip=/g)).toHaveLength(LABELS.length);
});

test("a meter goes yellow and red at its thresholds, either way round", () => {
  expect(meterState(46)).toBe("good");
  expect(meterState(74)).toBe("warn");
  expect(meterState(93)).toBe("crit");
  expect(meterState(22, [70, 90], "low")).toBe("warn");
  expect(html(<UsageMeter label="Share" progress={true} value={40} />)).toContain("var(--info)");
});

test("the activity ramp has five steps and zero for none", () => {
  expect(rampStep(0, 10)).toBe(0);
  expect(rampStep(1, 10)).toBe(1);
  expect(rampStep(10, 10)).toBe(5);
});

test("a status line with no data shows the absent outline, not a health colour", () => {
  const markup = html(
    <StatusLines
      labels={["1"]}
      rows={[{ name: "Service H", detail: "Reports", state: "none", history: ["none"] }]}
    />,
  );
  expect(markup).toContain("No data");
  expect(markup).toContain("sc-c-none");
  expect(markup).not.toContain("sc-c-good");
});

test("the stepper marks the current step", () => {
  const markup = html(<Stepper current={1} steps={["Planned", "Built", "Done"]} />);
  expect(markup).toMatch(/<li aria-current="step">.*Built/);
});

test("the needs-you strip is not drawn when nothing waits", () => {
  expect(html(<NeedsYouStrip items={[]} />)).toBe("");
  expect(html(<NeedsYouStrip items={["Approve"]} />)).toContain('aria-label="Needs you"');
});

test("a critical banner is read out as an alert; the others as a status", () => {
  expect(html(<PostureBanner title="Down" tone="crit" />)).toContain('role="alert"');
  expect(html(<PostureBanner title="Slow" tone="warn" />)).toContain('role="status"');
});

test("the site frame marks the current section and the docs layout the current page", () => {
  const frame = html(
    <SiteFrame
      brand={{ applicationTitle: "Kit" }}
      currentHref="/guides"
      nav={[
        { href: "/", label: "Home" },
        { href: "/guides", label: "Guides" },
      ]}
    >
      <p>Body</p>
    </SiteFrame>,
  );
  expect(frame).toMatch(/<a href="\/guides" aria-current="true">Guides<\/a>/);
  expect(frame).toContain('href="#main"');
  expect(frame).toContain('<main class="sc-site-main" id="main"');
  const docs = html(
    <DocsLayout
      crumbs={[{ label: "Home", href: "/" }, { label: "Chart" }]}
      currentHref="/guides/chart"
      section={{
        label: "Guides",
        href: "/guides",
        children: [{ label: "Chart", href: "/guides/chart" }],
      }}
      toc={[{ id: "one", label: "One" }]}
    >
      <h1>Chart</h1>
    </DocsLayout>,
  );
  expect(docs).toMatch(/<a href="\/guides\/chart" aria-current="page">Chart<\/a>/);
  expect(docs).toContain('href="#one"');
});

test("the last breadcrumb is the page itself and not a link", () => {
  const markup = html(<Breadcrumbs crumbs={[{ label: "Home", href: "/" }, { label: "Colour" }]} />);
  expect(markup).toContain('<a href="/">Home</a>');
  expect(markup).toContain('<span aria-current="page">Colour</span>');
});
