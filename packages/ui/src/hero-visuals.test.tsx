import { readFileSync } from "node:fs";
import { Sidebar } from "@cloudflare/kumo/components/sidebar";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { BrandMarksProvider, type BrandMarks } from "./brand-marks.tsx";
import {
  DottedGlobeView,
  themeColourValue,
  type GlobeFlow,
  type GlobeLand,
  type GlobePlace,
} from "./dotted-globe.tsx";
import {
  FLOW_MAX_PULSES,
  FlowField,
  FlowLink,
  FlowPath,
  flowPath,
  pulsesForShare,
  type FlowLinkProps,
} from "./flow-field.tsx";
import { LAND_ROWS, LAND_STEP, LAND_TOP } from "./globe-land.ts";
import {
  bubbleRadius,
  globeArcPath,
  globeDotsPath,
  landDots,
  projectGlobe,
} from "./globe-projection.ts";
import { PipelineFlow, ringInlet, type PipelineFlowProps } from "./pipeline-flow.tsx";
import { codeSides, PlaceMap, projectToSheet, type MapPlace } from "./place-map.tsx";
import { PrimarySidebar } from "./primary-sidebar.tsx";
import { SiteFrame } from "./site-frame.tsx";
import { worldOutlinePath } from "./world-dots.ts";

// ---------- flows ----------

const link: FlowLinkProps = { shape: "beam", from: { x: 0, y: 10 }, to: { x: 100, y: 10 } };
const renderLink = (props: Partial<FlowLinkProps> = {}) =>
  renderToStaticMarkup(
    <svg>
      <FlowLink {...link} {...props} />
    </svg>,
  );

test("a beam is straight; an arc leaves and arrives along its main direction", () => {
  expect(flowPath("beam", { x: 0, y: 10 }, { x: 100, y: 10 })).toBe("M0 10 L100 10");
  expect(flowPath("arc", { x: 0, y: 0 }, { x: 200, y: 100 })).toBe("M0 0 C100 0 100 100 200 100");
  expect(flowPath("arc", { x: 0, y: 0 }, { x: 50, y: 200 })).toBe("M0 0 C0 100 50 100 50 200");
});

test("volume is comet count: each comet is a tail and a head on the same path, staggered", () => {
  const markup = renderLink({ pulses: 3, pace: "steady" });
  expect(markup.match(/class="sc-flow-pulse"/g)).toHaveLength(3);
  expect(markup.match(/class="sc-flow-tail"/g)).toHaveLength(3);
  expect(markup.match(/class="sc-flow-head"/g)).toHaveLength(3);
  expect([...markup.matchAll(/--sc-flow-delay:([^;"]+)/g)].map((match) => match[1])).toEqual([
    "0s",
    "-1.0666666666666667s",
    "-2.1333333333333333s",
  ]);
  expect(markup).toContain("--sc-flow-duration:3.2s");
  expect(markup).toContain('pathLength="100"');
});

test("activity is pace, and the comet count is clamped to 0..6", () => {
  expect(renderLink({ pace: "fast" })).toContain("--sc-flow-duration:1.8s");
  expect(renderLink({ pace: "slow" })).toContain("--sc-flow-duration:4.8s");
  expect(renderLink({ pulses: 40 }).match(/sc-flow-pulse/g)).toHaveLength(FLOW_MAX_PULSES);
  expect(renderLink({ pulses: -2 })).not.toContain("sc-flow-pulse");
});

test("an idle or held link draws the rail and its end node but no comets and no ping", () => {
  const idle = renderLink({ pulses: 0 });
  expect(idle).toContain('data-idle="true"');
  expect(idle).toContain("sc-flow-rail");
  expect(idle).toContain("sc-flow-node");
  expect(idle).not.toContain("sc-flow-ring");
  const held = renderLink({ pulses: 4, held: true });
  expect(held).toContain('data-held="true"');
  expect(held).not.toContain("sc-flow-pulse");
});

test("the state is a data attribute the stylesheet colours; the default is neutral", () => {
  expect(renderLink()).toContain('data-state="neutral"');
  expect(renderLink({ state: "warn", shape: "arc" })).toMatch(/data-shape="arc" data-state="warn"/);
  expect(renderLink({ arrival: false })).not.toContain("sc-flow-node");
});

test("the field is one labelled image that can be forced to the reduced-motion picture", () => {
  const markup = renderToStaticMarkup(
    <FlowField height={40} label="A flow" motion="reduced" width={200}>
      <FlowLink {...link} />
    </FlowField>,
  );
  expect(markup).toMatch(
    /^<svg class="sc-flow-field" viewBox="0 0 200 40" role="img" aria-label="A flow" data-motion="reduced" data-offscreen="false">/,
  );
});

test("comets by share: one to four, none for none", () => {
  expect(pulsesForShare(0, 100)).toBe(0);
  expect(pulsesForShare(1, 100)).toBe(1);
  expect(pulsesForShare(50, 100)).toBe(3);
  expect(pulsesForShare(100, 100)).toBe(4);
});

test("the stylesheet pauses flows off screen and stops them under reduced motion", () => {
  const css = readFileSync(new URL("./secretcity-viz.css", import.meta.url), "utf8");
  expect(css).toContain('.sc-flow-field[data-offscreen="true"] .sc-flow *');
  expect(css).toMatch(/animation-play-state: paused/);
  const reduced = css.slice(css.lastIndexOf("@media (prefers-reduced-motion: reduce)"));
  expect(reduced).toMatch(/\.sc-flow-pulse,\s*\.sc-flow-ring \{\s*display: none;/);
  expect(reduced).toMatch(/animation: none/);
});

// ---------- globe ----------

const land: GlobeLand = { kind: "ready", dots: landDots(LAND_ROWS, LAND_TOP, LAND_STEP) };
const PLACES: readonly GlobePlace[] = [
  { id: "N", name: "Region north", lat: 60, lon: 15, value: 3200 },
  { id: "E", name: "Region east", lat: 36, lon: 128, value: 2700, state: "warn" },
  { id: "W", name: "Region west", lat: 39, lon: -98, value: 4100 },
  { id: "O", name: "Origin", lat: 44, lon: 52, kind: "origin" },
];
const renderGlobe = (extra: Partial<Parameters<typeof DottedGlobeView>[0]> = {}) =>
  renderToStaticMarkup(
    <DottedGlobeView
      centre={{ lon: 40, lat: 30 }}
      label="Places"
      land={land}
      places={PLACES}
      valueWord="requests"
      {...extra}
    />,
  );

test("the globe draws the near side only: bubbles by area, the kind as a place mark", () => {
  const markup = renderGlobe();
  expect(markup.match(/class="sc-globe-svg"/g)).toHaveLength(1);
  expect(markup).toContain('class="sc-globe-land"');
  expect(markup).toContain('data-place="N"');
  expect(markup).toContain('data-place="E"');
  // Region west is on the far side from 40 E.
  expect(markup).not.toContain('data-place="W"');
  expect(markup).toContain('data-kind="origin"');
  expect(markup).toContain('data-mark="diamond"');
  expect(markup).toContain("Region west: 4,100 requests");
});

test("the legend says the globe turns only when it can; a static render is not turning", () => {
  expect(renderGlobe()).toContain('data-turning="false"');
  expect(renderGlobe()).not.toContain("Turns slowly");
  expect(renderGlobe({ canTurn: true })).toContain("Turns slowly and pauses under the pointer");
});

test("the land fails to load: the same places as a ranked list", () => {
  const markup = renderGlobe({ land: { kind: "failed" } });
  expect(markup).toContain("data-globe-fallback");
  expect(markup).toContain("Region west");
  expect(markup).not.toContain("sc-globe-svg");
});

test("the projection: the centre at the middle, the far side hidden, bubbles by area", () => {
  const centre = { lon: 10, lat: 45 };
  const middle = projectGlobe(centre.lon, centre.lat, centre, 100);
  expect(Math.abs(middle.x)).toBeLessThan(1e-9);
  expect(Math.abs(middle.y)).toBeLessThan(1e-9);
  expect(projectGlobe(centre.lon + 180, -centre.lat, centre, 100).visible).toBe(false);
  expect(bubbleRadius(100, 100, 30)).toBe(30);
  expect(bubbleRadius(25, 100, 30)).toBe(15);
  expect(bubbleRadius(0, 100, 30)).toBe(0);
  expect(globeDotsPath([[centre.lon, centre.lat]], centre, 100)).toBe("M0 0h0");
  const dots = landDots(LAND_ROWS, LAND_TOP, LAND_STEP);
  expect(dots.length).toBeGreaterThan(3_000);
  expect(dots.length).toBeLessThan(8_000);
});

// ---------- hero options: globe flows, bubble colour, label side ----------

const FLOWS: readonly GlobeFlow[] = [
  { from: "N", to: "E", pulses: 3 },
  { from: "O", to: { lat: 0, lon: 30 }, state: "change", className: "my-theme-flow" },
  // Region west is on the far side: this flow starts behind the globe.
  { from: "W", to: "O" },
  // An unknown place draws nothing.
  { from: "N", to: "missing" },
];

test("globe flows are drawn over the bubbles and under the marks, info by default", () => {
  const markup = renderGlobe({ flows: FLOWS });
  expect(markup.match(/class="sc-flow-field sc-globe-flows"/g)).toHaveLength(1);
  const flows = markup.slice(markup.indexOf("sc-globe-flows"));
  expect(flows.match(/<g class="sc-flow[ "]/g)).toHaveLength(3);
  expect(flows).toContain('data-state="info"');
  expect(flows).toContain('class="sc-flow my-theme-flow"');
  const lastBubble = markup.lastIndexOf('class="sc-globe-bubble-centre"');
  const firstMark = markup.indexOf('data-mark="diamond"');
  const flowsAt = markup.indexOf("sc-globe-flows");
  expect(lastBubble).toBeLessThan(flowsAt);
  expect(flowsAt).toBeLessThan(firstMark);
  expect(renderGlobe()).not.toContain("sc-globe-flows");
});

test("globe flows turn with the globe and keep still under reduced motion and off screen", () => {
  const still = renderGlobe({ flows: FLOWS });
  expect(still).toContain('data-motion="reduced"');
  expect(still).toContain('data-offscreen="false"');
  const moving = renderGlobe({ flows: FLOWS, canTurn: true, offscreen: true });
  expect(moving).toContain('data-motion="auto"');
  expect(moving).toContain('data-offscreen="true"');
  expect(renderGlobe({ flows: FLOWS, canTurn: true, motion: "reduced" })).toContain(
    'data-motion="reduced"',
  );
  const path = (markup: string) => /class="sc-flow-rail" d="([^"]+)"/.exec(markup)?.[1];
  expect(path(renderGlobe({ flows: FLOWS, turn: 8 }))).not.toBe(path(still));
});

test("a globe arc is hidden where it passes behind the globe, and lifted off it in the middle", () => {
  const centre = { lon: 0, lat: 0 };
  const near = globeArcPath({ lon: -20, lat: 0 }, { lon: 20, lat: 0 }, centre, 100);
  expect(near?.d.startsWith("M")).toBe(true);
  expect(near?.d).not.toMatch(/.M/);
  expect(near?.start.visible).toBe(true);
  expect(near?.end.visible).toBe(true);
  // The middle of the arc stands off the sphere: above the equator line, y up is negative.
  const mid = /L(-?[\d.]+) (-?[\d.]+)/.exec(near?.d.slice(near.d.length / 2) ?? "");
  expect(Number(mid?.[2] ?? 0)).toBeLessThanOrEqual(0);
  const behind = globeArcPath({ lon: 150, lat: 0 }, { lon: 170, lat: 10 }, centre, 100);
  expect(behind).toBeUndefined();
  const across = globeArcPath({ lon: 60, lat: 0 }, { lon: 140, lat: 0 }, centre, 100);
  expect(across?.start.visible).toBe(true);
  expect(across?.end.visible).toBe(false);
});

test("an arc to the far side stops at the globe's edge and never loops out beyond it", () => {
  const centre = { lon: 0, lat: 0 };
  const radius = 100;
  // From the near side to a place behind the globe.
  const across = globeArcPath({ lon: 40, lat: 20 }, { lon: 150, lat: 30 }, centre, radius);
  expect(across?.start.visible).toBe(true);
  expect(across?.end.visible).toBe(false);
  const points = [...(across?.d ?? "").matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map((match) => ({
    x: Number(match[1]),
    y: Number(match[2]),
  }));
  expect(points.length).toBeGreaterThan(2);
  // Nothing of an arc with a hidden end stands out past the globe's disc.
  for (const point of points)
    expect(Math.hypot(point.x, point.y)).toBeLessThanOrEqual(radius + 0.1);
  // Both ends behind the globe: nothing at all, even where the lifted middle would peek over.
  expect(globeArcPath({ lon: 100, lat: 0 }, { lon: -100, lat: 0 }, centre, radius)).toBeUndefined();
  // In the globe, a flow from the far side keeps no arrival ring at its hidden end.
  const markup = renderGlobe({ flows: [{ from: "O", to: "W" }] });
  expect(markup).toContain("sc-flow-rail");
  expect(markup).not.toContain("sc-flow-ring");
  expect(markup).not.toContain("sc-flow-node");
});

test("a partly hidden arc is one continuous stretch, so a comet never jumps a gap", () => {
  const centre = { lon: 0, lat: 0 };
  for (const to of [
    { lon: 150, lat: 30 },
    { lon: 120, lat: -40 },
    { lon: -170, lat: 10 },
  ]) {
    const arc = globeArcPath({ lon: 20, lat: 10 }, to, centre, 100);
    expect(arc?.d.match(/M/g)).toHaveLength(1);
  }
  const markup = renderGlobe({
    flows: [
      { from: "O", to: "W" },
      { from: "N", to: "E" },
    ],
  });
  for (const match of markup.matchAll(/class="sc-flow-rail" d="([^"]+)"/g)) {
    expect(match[1]?.match(/M/g)).toHaveLength(1);
  }
});

test("a return globe flow arrives at its from end, and says so for a theme", () => {
  const forward = renderGlobe({ flows: [{ from: "N", to: "E" }] });
  const back = renderGlobe({ flows: [{ from: "N", to: "E", direction: "return" }] });
  expect(back).toContain('data-direction="return"');
  expect(forward).not.toContain("data-direction");
  const arrival = (markup: string) =>
    /<g transform="translate\(([^)]+)\)"><circle class="sc-flow-ring"/.exec(markup)?.[1];
  expect(arrival(forward)).toBeDefined();
  expect(arrival(back)).toBeDefined();
  expect(arrival(back)).not.toBe(arrival(forward));
});

test("a bubble takes a token or CSS variable colour; health wins; anything else is ignored", () => {
  expect(themeColourValue("data-2")).toBe("var(--data-2)");
  expect(themeColourValue("--my-ramp-3")).toBe("var(--my-ramp-3)");
  expect(themeColourValue("var(--my-ramp-3)")).toBe("var(--my-ramp-3)");
  expect(themeColourValue("#ff0000")).toBeUndefined();
  expect(themeColourValue("red; background: url(x)")).toBeUndefined();
  expect(themeColourValue(undefined)).toBeUndefined();
  const markup = renderGlobe({
    places: [
      { id: "N", name: "Region north", lat: 60, lon: 15, value: 3200, bubbleColour: "data-2" },
      {
        id: "E",
        name: "Region east",
        lat: 36,
        lon: 128,
        value: 2700,
        state: "warn",
        bubbleColour: "data-2",
      },
      { id: "S", name: "Region south", lat: 10, lon: 40, value: 900, bubbleColour: "#f00" },
    ],
  });
  expect(markup).toContain('data-place="N" style="--sc-globe-bubble:var(--data-2)"');
  expect(markup).not.toMatch(/data-place="E" style="--sc-globe-bubble:var\(--data-2\)"/);
  expect(markup).toMatch(/<g data-place="S">/);
  expect(renderGlobe()).toMatch(/<g data-place="N">/);
});

test("a globe label sits on the side a place names; auto keeps the edge rule", () => {
  const side = (markup: string, code: string) =>
    new RegExp(`data-code="${code}"[^>]*data-side="(\\w+)"`).exec(markup)?.[1];
  const auto = renderGlobe();
  expect(side(auto, "N")).toBe("right");
  expect(side(auto, "E")).toBe("left");
  const named = renderGlobe({
    places: PLACES.map((place) =>
      place.id === "N"
        ? { ...place, labelSide: "left" as const }
        : place.id === "E"
          ? { ...place, labelSide: "right" as const }
          : place,
    ),
  });
  expect(side(named, "N")).toBe("left");
  expect(side(named, "E")).toBe("right");
});

test("a map place's code keeps the side it names, and the rest place around it", () => {
  const sides = codeSides([
    { code: "A", point: { x: 100, y: 100 } },
    { code: "B", point: { x: 120, y: 100 }, side: "left" },
    { code: "C", point: { x: 400, y: 300 }, side: "auto" },
  ]);
  expect(sides.get("B")).toBe("left");
  expect(sides.get("A")).not.toBe("left");
  expect(sides.get("C")).toBe("right");
  const markup = renderToStaticMarkup(
    <PlaceMap
      hub={{ ...HUB, labelSide: "left" }}
      places={REGIONS.map((region, index) =>
        index === 2 ? { ...region, labelSide: "left" as const } : region,
      )}
    />,
  );
  expect(markup).toMatch(/data-code-side="left" data-place="RS"/);
  expect(markup).toMatch(/data-code-side="left" data-place="hub"/);
});

test("a flow link takes a class for a theme, and a return link runs back to its from end", () => {
  expect(renderLink({ className: "my-theme-flow" })).toContain('class="sc-flow my-theme-flow"');
  expect(renderLink()).toMatch(/<g class="sc-flow" /);
  const back = renderLink({ direction: "return" });
  expect(back).toContain('data-direction="return"');
  expect(back).toContain('d="M100 10 L0 10"');
  expect(back).toContain('transform="translate(0 10)"');
  expect(renderLink()).toContain('transform="translate(100 10)"');
  expect(renderLink()).not.toContain("data-direction");
  const free = renderToStaticMarkup(
    <svg>
      <FlowPath className="a b" d="M0 0 L10 0" direction="return" />
    </svg>,
  );
  expect(free).toContain('class="sc-flow a b"');
  expect(free).toContain('data-direction="return"');
});

// ---------- place map ----------

const REGIONS: readonly MapPlace[] = [
  { name: "Region west", lat: 39, lon: -98, state: "good", rate: "4.1k/s", value: 4100 },
  { name: "Region east", lat: 36, lon: 128, state: "warn", rate: "2.7k/s", value: 2700 },
  { name: "Region south", lat: -27, lon: 140, state: "good", rate: "0.9k/s", value: 900 },
];
const HUB = { name: "Hub", lat: 44, lon: 52, detail: "Every region sends here" } as const;

test("the place map: a source node, a flow to each place by its state, and on to the hub", () => {
  const markup = renderToStaticMarkup(
    <PlaceMap
      hub={HUB}
      places={REGIONS}
      source={{ name: "Requests", figures: [{ label: "served", value: "12.9k", state: "good" }] }}
    />,
  );
  expect(markup).toContain('class="sc-placemap-outline"');
  expect(markup.match(/data-flows="source"/g)).toHaveLength(1);
  const source = markup.slice(
    markup.indexOf('data-flows="source"'),
    markup.indexOf('data-flows="hub"'),
  );
  expect(source.match(/class="sc-flow"/g)).toHaveLength(3);
  expect(source).toContain('data-state="warn"');
  expect(source).toContain('data-state="info"');
  expect(markup).toContain('data-place="RW"');
  expect(markup).toContain('data-kind="edge"');
  expect(markup).toContain('data-kind="origin"');
  expect(markup).toContain("Region east needs a look.");
});

test("place codes take the first free side and never cover a neighbour", () => {
  const sides = codeSides([
    { code: "A", point: { x: 100, y: 100 } },
    { code: "B", point: { x: 120, y: 100 } },
    { code: "C", point: { x: 400, y: 300 } },
  ]);
  expect(sides.get("A")).toBe("left");
  expect(sides.get("B")).toBe("right");
  expect(sides.get("C")).toBe("right");
});

test("places land on the dotted world: north above south, east right of west", () => {
  const north = projectToSheet(60, 10);
  const south = projectToSheet(-30, 10);
  const east = projectToSheet(0, 120);
  const west = projectToSheet(0, -80);
  expect(north.y).toBeLessThan(south.y);
  expect(east.x).toBeGreaterThan(west.x);
  expect(worldOutlinePath().length).toBeGreaterThan(1_000);
});

// ---------- brand marks ----------

const THEME: BrandMarks = {
  lockup: <span data-theme-lockup="">Theme lockup</span>,
  placeMarks: { edge: () => <rect data-theme-edge="" height={4} width={4} /> },
};

test("place marks fall back to the kit's diamond and ringed dot; a theme replaces a kind", () => {
  const plain = renderToStaticMarkup(<PlaceMap hub={HUB} places={REGIONS} />);
  expect(plain).toContain('data-mark="ringed-dot"');
  expect(plain).toContain('data-mark="diamond"');
  const themed = renderToStaticMarkup(
    <BrandMarksProvider marks={THEME}>
      <PlaceMap hub={HUB} places={REGIONS} />
    </BrandMarksProvider>,
  );
  expect(themed.match(/data-theme-edge=""/g)).toHaveLength(3);
  expect(themed).not.toContain('data-mark="ringed-dot"');
  // The kind the theme left out keeps the kit's mark.
  expect(themed).toContain('data-mark="diamond"');
});

test("a theme's lockup takes the place of the tile lockup in both frames", () => {
  const brand = { applicationTitle: "Kit", tileLetter: "k" } as const;
  const site = (marks: BrandMarks) =>
    renderToStaticMarkup(
      <BrandMarksProvider marks={marks}>
        <SiteFrame brand={brand} currentHref="/" nav={[{ href: "/", label: "Home" }]}>
          <p>Body</p>
        </SiteFrame>
      </BrandMarksProvider>,
    );
  expect(site({})).not.toContain("data-theme-lockup");
  expect(site(THEME)).toContain('data-theme-lockup="">Theme lockup');
  const sidebar = renderToStaticMarkup(
    <BrandMarksProvider marks={THEME}>
      <Sidebar.Provider collapsible="icon" defaultOpen variant="sidebar">
        <PrimarySidebar brand={brand} currentPath="/" groups={[]} />
      </Sidebar.Provider>
    </BrandMarksProvider>,
  );
  expect(sidebar).toContain('data-theme-lockup="">Theme lockup');
});

// ---------- pipeline ----------

const PIPELINE: PipelineFlowProps = {
  label: "Four sources into intake, kept and served to two readers.",
  sources: [
    { id: "a", name: "Source A", value: 900, figure: "900", state: "good" },
    { id: "b", name: "Source B", value: 300, figure: "300", state: "warn", word: "Thin" },
    {
      id: "c",
      name: "Source C",
      value: 0,
      state: "none",
      inactive: true,
      sub: "waits for its first item",
    },
  ],
  consumers: [
    { id: "x", name: "Search", state: "good" },
    { id: "y", name: "Reports", state: "good" },
  ],
  intake: {
    heading: "Intake",
    figure: "1.2k",
    caption: "items today",
    accepted: "99.3% accepted",
    setAsideShare: 0.007,
    setAsideTitle: "8 set aside",
    setAsideNote: "Malformed items wait for a look.",
  },
  kept: { heading: "Kept", title: "22 tables", sub: "7.9 GB" },
  served: { heading: "Served", title: "indexed hourly", sub: "typical answer in 0.2 s" },
};

test("the pipeline: comets by share from each source, held rails for the inactive, a ring with its set-aside arc", () => {
  const markup = renderToStaticMarkup(<PipelineFlow {...PIPELINE} />);
  expect(markup).toContain('class="sc-pipe-ring-arc"');
  expect(markup).toContain("99.3% accepted");
  expect(markup).toContain('data-held="true"');
  expect(markup).toContain('data-inactive="true"');
  expect(markup).toContain(">Thin<");
  expect(markup).toContain("Four sources into intake");
  expect(ringInlet(0, 3).y).toBeLessThan(ringInlet(2, 3).y);
});
