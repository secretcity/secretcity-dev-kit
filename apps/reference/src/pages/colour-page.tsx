import type { ReactNode } from "react";
import { Check, WarningCircle, X } from "@phosphor-icons/react";
import {
  AbsentBadge,
  BarChart,
  Breadcrumbs,
  ChangeBadge,
  COLOR_TOKENS,
  dataTip,
  HealthBadge,
  InfoBadge,
  LineChart,
  NeedsYouBadge,
  RampLegend,
  SERIES_BESIDE_HEALTH,
  seriesColour,
  SeverityBadge,
  SINGLE_SERIES_COLOUR,
  StatTile,
  StatusStrip,
  TextAdded,
  TextRemoved,
  VersionBadge,
  VersionChange,
  type ColorTokenName,
} from "@secretcity/ui";
import { Button } from "@cloudflare/kumo/components/button";
import { renderRouterLink } from "../lib/router-link.tsx";
import { daysEnding28Nov, stateHistory, wave } from "../lib/pattern-samples.ts";

/** The light and dark values of a token, "light / dark", or one value when they match. */
export function tokenValues(token: ColorTokenName): string {
  const { dark, light } = COLOR_TOKENS[token];
  return light === dark ? light : `${light} / ${dark}`;
}

function Swatch({
  meaning,
  name,
  outline = false,
  token,
}: {
  name: string;
  token: ColorTokenName;
  meaning: string;
  outline?: boolean;
}) {
  return (
    <div className="sc-swatch">
      <span
        className={`sc-swatch-chip${outline ? " sc-outline" : ""}`}
        style={outline ? undefined : { background: `var(--${token})` }}
      />
      <div className="flex flex-col gap-0.5 px-3 py-2.5">
        <b className="text-[14px]">{name}</b>
        <span className="small">{meaning}</span>
        <code className="text-[11px] break-all text-ink-muted">{token}</code>
        <span className="sc-tab text-[12px] text-ink-muted">{tokenValues(token)}</span>
      </div>
    </div>
  );
}

function SwatchGrid({ children }: { children: ReactNode }) {
  return (
    <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,160px),1fr))]">
      {children}
    </div>
  );
}

function DoDont({
  caption,
  children,
  kind,
}: {
  kind: "do" | "dont";
  caption: ReactNode;
  children: ReactNode;
}) {
  const isDo = kind === "do";
  return (
    <div className="flex min-w-0 flex-col border border-line bg-surface">
      <div
        className={`small flex items-center gap-2 border-b border-line px-3 py-2 font-semibold ${isDo ? "text-data-good-text" : "text-data-critical-text"}`}
      >
        {isDo ? <Check aria-hidden={true} size={16} /> : <X aria-hidden={true} size={16} />}
        {isDo ? "Do" : "Don’t"}
      </div>
      <div className="flex flex-1 flex-col justify-center gap-3 p-4">{children}</div>
      <div className="small border-t border-line px-3 py-2.5 text-ink-muted">{caption}</div>
    </div>
  );
}

const WHERE: readonly (readonly [string, ReactNode, string])[] = [
  ["Page ground, cards, rail", <InfoBadge key="t">Theme</InfoBadge>, "bg, surface, chrome"],
  ["Primary button", <InfoBadge key="t">Theme</InfoBadge>, "inverse, on-inverse"],
  ["Needs you count and strip badge", <NeedsYouBadge key="n" />, "red"],
  [
    "Health badge, banner, tile edge",
    <HealthBadge health="healthy" key="h" label="Health" />,
    "data-good, data-warning, data-critical",
  ],
  [
    "Priority P1 to P4",
    <SeverityBadge key="s" severity="P2" />,
    "data-critical, data-serious, data-warning, outline",
  ],
  [
    "Validation errors",
    <HealthBadge health="down" key="v" label="Critical" />,
    "data-critical, data-critical-text",
  ],
  ["One measure on a chart, sparkline", <InfoBadge key="i">Information</InfoBadge>, "data-1"],
  [
    "Version, stage, count, link, selection",
    <InfoBadge key="i">Information</InfoBadge>,
    "info, info-wash, info-text",
  ],
  [
    "New, changed, rolling out, added text",
    <ChangeBadge key="c">Change</ChangeBadge>,
    "change, change-wash",
  ],
  ["No data, Other", <AbsentBadge key="a">Absence</AbsentBadge>, "data-other, line-strong outline"],
  [
    "Series by category",
    <InfoBadge key="i">Categorical</InfoBadge>,
    SERIES_BESIDE_HEALTH.join(", "),
  ],
  ["Busy or quiet", <InfoBadge key="i">Sequential</InfoBadge>, "data-seq-blue-*"],
];

/**
 * Colour: theme colours against the information palette. Every swatch is drawn from the kit's
 * own tokens and switches with the mode; the values printed are light / dark.
 */
export function ColourPage() {
  const bars = wave(12, 30, 8, 601).map((value) => [value]);
  const twelve = Array.from({ length: 12 }, (_, index) => String(index + 1));
  const lines = [30, 22, 14].map((base, index) => wave(20, base, base * 0.2, index + 1));
  const twenty = Array.from({ length: 20 }, (_, index) => String(index));
  const regionNames = ["Region west", "Region north", "Region east"];
  return (
    <div className="mx-auto flex max-w-[1280px] flex-col gap-6 px-6 py-8">
      <Breadcrumbs
        crumbs={[{ label: "Home", href: "/" }, { label: "Colour" }]}
        renderLink={renderRouterLink}
      />
      <div className="flex max-w-[760px] flex-col gap-2">
        <h1 className="m-0 text-[26px] leading-8 font-extrabold tracking-tight md:text-[32px] md:leading-[38px]">
          Theme colours and the information palette
        </h1>
        <p className="m-0 text-[17px] leading-[27px] text-ink-muted">
          Two families with two jobs. Theme colours build the frame and stay black and white, with
          one red for what needs you. The information palette carries meaning on data: every colour
          answers a question.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section aria-label="Theme colours" className="sc-card">
          <div className="flex items-center justify-between">
            <h2 className="m-0 text-h3">Theme colours</h2>
            <InfoBadge>Chrome</InfoBadge>
          </div>
          <p className="small m-0 text-ink-muted">
            Black and white frame the page: ground, surfaces, lines, ink. One red, used only for
            what needs a person.
          </p>
          <div className="border border-line bg-bg">
            <div className="flex h-10 items-center gap-2 border-b border-line bg-chrome px-2.5">
              <span className="small font-semibold">Workspace</span>
              <span className="flex-1" />
              <NeedsYouBadge count={2} />
            </div>
            <div className="grid min-h-[120px] grid-cols-[70px_1fr]">
              <div className="flex flex-col gap-1.5 border-r border-line bg-chrome p-2">
                <i className="block h-1.5 w-4/5 bg-ink" />
                <i className="block h-1.5 w-3/5 bg-line" />
                <i className="block h-1.5 w-[70%] bg-line" />
              </div>
              <div className="grid grid-cols-2 gap-2 p-2.5">
                <div className="h-11 border border-line bg-surface" />
                <div className="h-11 border border-line bg-surface" />
                <div className="col-span-2 flex h-11 items-center justify-end border border-line bg-surface px-2">
                  <Button size="sm" variant="primary">
                    Save
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </section>
        <section aria-label="Information palette" className="sc-card">
          <div className="flex items-center justify-between">
            <h2 className="m-0 text-h3">Information palette</h2>
            <InfoBadge>Meaning</InfoBadge>
          </div>
          <p className="small m-0 text-ink-muted">
            Colour on data carries meaning: health, information, change, absence, then categories
            and intensity.
          </p>
          <div className="flex flex-wrap gap-2">
            <HealthBadge health="healthy" />
            <HealthBadge health="degraded" />
            <HealthBadge health="down" />
            <VersionBadge version="v4" />
            <ChangeBadge>Changed</ChangeBadge>
            <AbsentBadge>No data</AbsentBadge>
          </div>
          <BarChart
            columns={wave(16, 20, 6, 610).map((value) => [value])}
            height={70}
            label="Single series in blue"
            labels={Array.from({ length: 16 }, (_, index) => String(index))}
            series={[{ name: "Value", colour: SINGLE_SERIES_COLOUR }]}
            tips={false}
            xTicks={3}
          />
          <StatusStrip
            height={14}
            labels={daysEnding28Nov(40)}
            states={stateHistory(40, 3, { slow: 3, bad: 1 })}
          />
        </section>
      </div>

      <h2 className="m-0 mt-6 text-h2" id="theme">
        Theme colours
      </h2>
      <p className="m-0 max-w-[72ch] text-ink-muted">
        The chrome. Light puts content on the brightest layer (white cards on an off-white ground);
        dark keeps a black ground. Values show light / dark.
      </p>
      <SwatchGrid>
        <Swatch meaning="The page behind everything." name="Ground" token="bg" />
        <Swatch meaning="Cards and panels: where content lives." name="Surface" token="surface" />
        <Swatch meaning="Rail, header, footer, dock." name="Chrome" token="chrome" />
        <Swatch meaning="Hairlines between things." name="Line" token="line" />
        <Swatch
          meaning="Inputs, outlines, the absent state."
          name="Strong line"
          token="line-strong"
        />
        <Swatch meaning="Text and figures." name="Ink" token="ink" />
        <Swatch meaning="Labels, units, secondary text." name="Muted ink" token="ink-muted" />
        <Swatch
          meaning="The primary button: black in light, white in dark."
          name="Inverse"
          token="inverse"
        />
        <Swatch
          meaning="Needs you: the count and the strip badge. Nothing else."
          name="Brand red"
          token="red"
        />
      </SwatchGrid>

      <h2 className="m-0 mt-6 text-h2" id="health">
        Health
      </h2>
      <p className="m-0 max-w-[72ch] text-ink-muted">
        Green, yellow, red, and orange between them for priority. Only for things that have a state,
        and for validation errors, which use the critical colour.
      </p>
      <SwatchGrid>
        <Swatch meaning="Works as it should." name="Healthy" token="data-good" />
        <Swatch meaning="Degraded or close to a limit. P3." name="Warning" token="data-warning" />
        <Swatch meaning="Between warning and critical. P2." name="Serious" token="data-serious" />
        <Swatch
          meaning="Down or failing. P1. Not the brand red."
          name="Critical"
          token="data-critical"
        />
        <Swatch
          meaning="Behind a healthy badge or banner."
          name="Healthy wash"
          token="data-good-wash"
        />
        <Swatch
          meaning="Words in a critical state, and validation errors."
          name="Critical text"
          token="data-critical-text"
        />
      </SwatchGrid>

      <h2 className="m-0 mt-6 text-h2" id="info">
        Information, change and absence
      </h2>
      <p className="m-0 max-w-[72ch] text-ink-muted">
        Blue says &ldquo;here is a fact&rdquo;; violet says &ldquo;this changed&rdquo;; grey says
        &ldquo;nothing here&rdquo;. Grey is never used to emphasise.
      </p>
      <SwatchGrid>
        <Swatch
          meaning="Versions, stages, counts, selection, links."
          name="Information"
          token="info"
        />
        <Swatch meaning="Behind an information badge." name="Information tint" token="info-wash" />
        <Swatch meaning="Any one measure on a chart." name="Single series" token="data-1" />
        <Swatch meaning="New, edited, rolling out." name="Change" token="change" />
        <Swatch
          meaning="Behind a change badge or added text."
          name="Change tint"
          token="change-wash"
        />
        <Swatch
          meaning="No data, or Other in a share. Never emphasis."
          name="Absence"
          token="data-other"
        />
        <Swatch
          meaning="An absent state: an outline, not a fill."
          name="Outline"
          outline={true}
          token="line-strong"
        />
      </SwatchGrid>

      <h2 className="m-0 mt-6 text-h2" id="scales">
        Categories and scales
      </h2>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <section aria-label="Categorical" className="sc-card">
          <h3 className="m-0 text-h3">Categorical</h3>
          <p className="small m-0 text-ink-muted">
            Sixteen slots. Beside health states the order is fixed:{" "}
            <code>SERIES_BESIDE_HEALTH</code>, read with <code>seriesColour(index)</code>.
          </p>
          <div className="flex flex-wrap gap-3">
            {SERIES_BESIDE_HEALTH.map((token, index) => (
              <span className="inline-flex items-center gap-1.5" key={token}>
                <i className="inline-block size-3.5" style={{ background: seriesColour(index) }} />
                <code className="text-[11px] text-ink-muted">{token}</code>
              </span>
            ))}
          </div>
          <div className="sc-ramprow">
            {Array.from({ length: 16 }, (_, index) => `data-${index + 1}` as ColorTokenName).map(
              (token) => (
                <i
                  key={token}
                  style={{ background: `var(--${token})` }}
                  {...dataTip(token, tokenValues(token))}
                />
              ),
            )}
          </div>
        </section>
        <section aria-label="Sequential blue" className="sc-card">
          <h3 className="m-0 text-h3">Sequential blue</h3>
          <p className="small m-0 text-ink-muted">
            Intensity: fewer to more. Heat grids and activity strips.
          </p>
          <div className="sc-ramprow">
            {[100, 200, 300, 400, 500, 600, 700, 800, 900].map((step) => (
              <i key={step} style={{ background: `var(--data-seq-blue-${step})` }} />
            ))}
          </div>
          <div className="sc-axis">
            <span>data-seq-blue-100</span>
            <span>900</span>
          </div>
        </section>
        <section aria-label="Diverging" className="sc-card">
          <h3 className="m-0 text-h3">Diverging</h3>
          <p className="small m-0 text-ink-muted">
            Above and below a middle, such as change against last week.
          </p>
          <div className="sc-ramprow">
            {[
              "cool-5",
              "cool-4",
              "cool-3",
              "cool-2",
              "cool-1",
              "mid",
              "warm-1",
              "warm-2",
              "warm-3",
              "warm-4",
              "warm-5",
            ].map((step) => (
              <i key={step} style={{ background: `var(--data-div-${step})` }} />
            ))}
          </div>
          <div className="sc-axis">
            <span>Below</span>
            <span>Middle</span>
            <span>Above</span>
          </div>
        </section>
      </div>

      <h2 className="m-0 mt-6 text-h2" id="where">
        Where each colour goes
      </h2>
      <div className="sc-card sc-flush">
        <div className="sc-table-scroll">
          <table className="sc-dt">
            <thead>
              <tr>
                <th scope="col">Element</th>
                <th scope="col">Family</th>
                <th scope="col">Tokens</th>
              </tr>
            </thead>
            <tbody>
              {WHERE.map(([element, family, tokens]) => (
                <tr key={element}>
                  <td>{element}</td>
                  <td>{family}</td>
                  <td>
                    <code className="text-[12px]">{tokens}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <h2 className="m-0 mt-6 text-h2" id="dodont">
        Do and don&rsquo;t
      </h2>
      <p className="m-0 text-ink-muted">Each pair is drawn from a surface in the kit.</p>
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))]">
        <DoDont
          caption="Red on a chart reads as bad when nothing is wrong. Grey makes it look absent."
          kind="dont"
        >
          <BarChart
            columns={bars}
            height={90}
            label="Bars in grey"
            labels={twelve}
            series={[{ name: "Items", colour: "var(--data-other)" }]}
            tips={false}
            xTicks={3}
          />
        </DoDont>
        <DoDont caption="One measure in blue, data-1. From Charts, bars over time." kind="do">
          <BarChart
            columns={bars}
            height={90}
            label="Bars in blue"
            labels={twelve}
            series={[{ name: "Items", colour: SINGLE_SERIES_COLOUR }]}
            tips={false}
            xTicks={3}
          />
        </DoDont>
        <DoDont caption="Health colours as categories: Region east looks broken." kind="dont">
          <LineChart
            height={90}
            label="Regions in health colours"
            labels={twenty}
            series={["var(--data-good)", "var(--data-warning)", "var(--data-critical)"].map(
              (colour, index) => ({
                name: regionNames[index] ?? "",
                colour,
                values: lines[index] ?? [],
              }),
            )}
            xTicks={3}
          />
        </DoDont>
        <DoDont
          caption="Categories in the order beside health. From Charts, several series."
          kind="do"
        >
          <LineChart
            height={90}
            label="Regions in categorical colours"
            labels={twenty}
            series={regionNames.map((name, index) => ({
              name,
              colour: seriesColour(index),
              values: lines[index] ?? [],
            }))}
            xTicks={3}
          />
        </DoDont>
        <DoDont
          caption="Down is the critical health colour; the brand red is kept for the needs-you count. From Overview."
          kind="do"
        >
          <div className="flex flex-wrap items-center gap-2">
            <HealthBadge health="down" />
            <NeedsYouBadge />
          </div>
        </DoDont>
        <DoDont
          caption="Change in violet, versions in blue. Never green and red for a change. From Detail view."
          kind="do"
        >
          <p className="m-0">
            Reads now use the <TextRemoved>old index</TextRemoved> <TextAdded>new index</TextAdded>
          </p>
          <div className="flex flex-wrap gap-2">
            <VersionChange from="v9" to="v10" />
            <VersionBadge state="in-use" version="v4" />
          </div>
        </DoDont>
        <DoDont
          caption="Rounded badges; P1 starts at the danger red and steps down. From Overview, open issues."
          kind="do"
        >
          <div className="flex flex-wrap gap-2">
            <SeverityBadge severity="P1" />
            <SeverityBadge severity="P2" />
            <SeverityBadge severity="P3" />
            <SeverityBadge severity="P4" />
          </div>
        </DoDont>
        <DoDont
          caption="A 4px edge and a coloured delta; the figure stays in ink. From Overview, figures."
          kind="do"
        >
          <StatTile
            delta={{ direction: "up", text: "0.2 pt worse", good: false }}
            icon={<WarningCircle aria-hidden={true} size={16} />}
            label="Error rate"
            tone="warn"
            unit="%"
            value="0.41"
          />
        </DoDont>
        <DoDont caption="Green to red for busy and quiet turns volume into a verdict." kind="dont">
          <div className="sc-heat-row">
            {(
              [
                "good",
                "good",
                "good",
                "warn",
                "warn",
                "crit",
                "crit",
                "warn",
                "good",
                "good",
              ] as const
            ).map((state, index) => (
              <i className={`sc-c-${state}`} key={index} />
            ))}
          </div>
        </DoDont>
        <DoDont caption="Intensity in the sequential blue ramp. From Status, activity." kind="do">
          <div className="sc-heat-row">
            {[1, 2, 2, 3, 4, 5, 5, 4, 3, 2].map((step, index) => (
              <i className={`sc-r${step}`} key={index} />
            ))}
          </div>
          <RampLegend />
        </DoDont>
      </div>
    </div>
  );
}
