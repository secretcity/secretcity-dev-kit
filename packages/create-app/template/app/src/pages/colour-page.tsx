import { Fragment, type ReactNode } from "react";
import { ArrowUp, Check, WarningCircle, X } from "@phosphor-icons/react";
import {
  AbsentBadge,
  BarChart,
  ChangeBadge,
  COLOR_TOKENS,
  dataTip,
  HealthBadge,
  LineChart,
  NeedsYouBadge,
  Pager,
  RampLegend,
  SERIES_BESIDE_HEALTH,
  seriesColour,
  SeverityBadge,
  SINGLE_SERIES_COLOUR,
  TextAdded,
  TextRemoved,
  VersionBadge,
  VersionChange,
  type ColorTokenName,
} from "@secretcity/ui";
import { wave } from "../lib/pattern-samples.ts";
import { GUIDES, Guide, GuideTable, HOME, Lede } from "./guides-pages.tsx";
import { renderRouterLink } from "../lib/router-link.tsx";

/** The light and dark values of a token, "light / dark", or one value when they match. */
export function tokenValues(token: ColorTokenName): string {
  const { dark, light } = COLOR_TOKENS[token];
  return light === dark ? light : `${light} / ${dark}`;
}

/** A token name that may break after a hyphen, never inside a word. */
function BreakableToken({ name }: { readonly name: string }) {
  return (
    <>
      {name.split(/(?<=-)/).map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? <wbr /> : null}
          {part}
        </Fragment>
      ))}
    </>
  );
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
  const values = tokenValues(token);
  return (
    <div className="sc-swatch">
      <span
        className={`sc-swatch-chip${outline ? " sc-outline" : ""}`}
        style={outline ? undefined : { background: `var(--${token})` }}
      />
      <div className="flex flex-col gap-0.5 px-3 py-2.5">
        <b className="text-small">{name}</b>
        <span className="small">{meaning}</span>
        <span className="font-mono text-label tracking-normal text-ink-muted">
          <BreakableToken name={token} />
        </span>
        {values ? (
          <span className="sc-tab text-label tracking-normal text-ink-muted">{values}</span>
        ) : null}
      </div>
    </div>
  );
}

/** Swatches in a grid whose column count the caller picks so no row ends in a lone swatch. */
function SwatchGrid({ children, columns }: { children: ReactNode; columns: string }) {
  return <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${columns}`}>{children}</div>;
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
      <div className="small flex items-center gap-2 border-b border-line px-3 py-2 font-semibold text-ink">
        {isDo ? <Check aria-hidden={true} size={16} /> : <X aria-hidden={true} size={16} />}
        {isDo ? "Do" : "Don’t"}
      </div>
      <div className="flex flex-1 flex-col justify-center gap-3 p-4">{children}</div>
      <div className="small border-t border-line px-3 py-2.5 text-ink-muted">{caption}</div>
    </div>
  );
}

const DASH = <span className="text-ink-muted">–</span>;

/** Element, family (plain text), an example drawn from the kit, and the tokens. */
const WHERE: readonly (readonly [string, string, ReactNode, ReactNode])[] = [
  ["Page ground, cards, rail", "Theme", DASH, "bg, surface, chrome"],
  ["Primary button", "Theme", DASH, "inverse, on-inverse (default theme)"],
  [
    "Needs you count and strip badge",
    "Theme",
    <NeedsYouBadge key="n" />,
    <>
      the theme&rsquo;s accent (the <code>red</code> token)
    </>,
  ],
  [
    "Health badge, banner, tile edge",
    "Health",
    <HealthBadge health="healthy" key="h" label="Health" />,
    "data-good, data-warning, data-critical",
  ],
  [
    "Priority P1 to P4",
    "Health",
    <SeverityBadge key="s" severity="P2" />,
    "data-critical, data-serious, data-warning, outline",
  ],
  [
    "Validation errors",
    "Health",
    <HealthBadge health="down" key="v" label="Critical" />,
    "data-critical, data-critical-text",
  ],
  ["One measure on a chart, sparkline", "Information", DASH, "data-1"],
  [
    "Version, stage, count, link, selection",
    "Information",
    <VersionBadge key="i" version="v4" />,
    "info, info-wash, info-text",
  ],
  [
    "New, changed, rolling out, added text",
    "Change",
    <ChangeBadge key="c">Change</ChangeBadge>,
    "change, change-wash",
  ],
  [
    "No data, Other",
    "Absence",
    <AbsentBadge key="a">No data</AbsentBadge>,
    "data-other, line-strong outline",
  ],
  ["Series by category", "Categorical", DASH, SERIES_BESIDE_HEALTH.join(", ")],
  ["Busy or quiet", "Sequential", DASH, "data-seq-blue-*"],
];

const SEMANTIC_TOKENS = [
  { label: "Canvas", token: "--color-kumo-canvas", meaning: "The page ground: the kit's bg." },
  { label: "Base", token: "--color-kumo-base", meaning: "Cards and panels: the kit's surface." },
  {
    label: "Elevated",
    token: "--color-kumo-elevated",
    meaning: "Raised areas such as menus: surface-raised.",
  },
  { label: "Recessed", token: "--color-kumo-recessed", meaning: "Wells behind content: bg." },
  {
    label: "Tint",
    token: "--color-kumo-tint",
    meaning: "Light fills and hover rows: surface-raised.",
  },
  {
    label: "Brand",
    token: "--color-kumo-brand",
    meaning: "The theme's accent, kept for what needs a person.",
  },
  {
    label: "Info",
    token: "--color-kumo-info",
    meaning: "Muted ink on purpose: information is told apart by its label and icon.",
  },
  {
    label: "Success",
    token: "--color-kumo-success",
    meaning: "Ink on purpose: Kumo's success is neutral here. Health is the kit's own badge.",
  },
  {
    label: "Warning",
    token: "--color-kumo-warning",
    meaning: "Muted ink on purpose: Kumo's warning is neutral here. Health is the kit's own badge.",
  },
  {
    label: "Danger",
    token: "--color-kumo-danger",
    meaning: "The critical status colour, for errors and destructive buttons.",
  },
] as const;

const COLOUR_TOC = [
  { id: "theme", label: "Theme colours" },
  { id: "health", label: "Health" },
  { id: "info", label: "Information, change and absence" },
  { id: "scales", label: "Categories and scales" },
  { id: "where", label: "Where each colour goes" },
  { id: "semantic", label: "Kumo semantic tokens" },
  { id: "dodont", label: "Do and don’t" },
] as const;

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
    <Guide crumbs={[HOME, GUIDES, { label: "Colour" }]} href="/guides/colour" toc={COLOUR_TOC}>
      <Lede title="Colour">
        Two families with two jobs. Theme colours build the frame: ground, surfaces, lines and ink,
        with one accent for what needs you. The information palette carries meaning on data: every
        colour answers a question.
      </Lede>
      <div className="sc-prose max-w-none">
        <h2 id="theme">Theme colours</h2>
        <p>
          The chrome. Light puts content on the brightest layer (white cards on an off-white
          ground); dark keeps a black ground. Values show light / dark. The accent is the
          theme&rsquo;s own: it is kept for what needs a person.
        </p>
        <SwatchGrid columns="md:grid-cols-3">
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
            meaning="Solid fills that flip with the mode, such as the default theme's primary button."
            name="Inverse"
            token="inverse"
          />
          <Swatch
            meaning="Needs you: the count and the strip badge. Nothing else."
            name="Accent"
            token="red"
          />
        </SwatchGrid>
        <figure>
          <div aria-hidden={true} className="border border-line bg-bg">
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
                  <span className="small bg-inverse px-3 py-1 text-on-inverse">Save</span>
                </div>
              </div>
            </div>
          </div>
          <figcaption>
            A sketch of the frame in theme colours: ground, chrome, surfaces, the primary button and
            one accent badge. It is a picture, not a working form.
          </figcaption>
        </figure>
        <h2 id="health">Health</h2>
        <p>
          The health colours, with the priority steps between them. Only for things that have a
          state, and for validation errors, which use the critical colour.
        </p>
        <SwatchGrid columns="md:grid-cols-3">
          <Swatch meaning="Works as it should." name="Healthy" token="data-good" />
          <Swatch meaning="Degraded or close to a limit. P3." name="Warning" token="data-warning" />
          <Swatch meaning="Between warning and critical. P2." name="Serious" token="data-serious" />
          <Swatch
            meaning="Down or failing. P1. Not the theme's accent."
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

        <h2 id="info">Information, change and absence</h2>
        <p>
          The information colour (<code>info</code>) says &ldquo;here is a fact&rdquo;; the change
          colour (<code>change</code>) says &ldquo;this changed&rdquo;; grey says &ldquo;nothing
          here&rdquo;. Grey is never used to emphasise.
        </p>
        <SwatchGrid columns="md:grid-cols-3">
          <Swatch
            meaning="Versions, stages, counts, selection, links."
            name="Information"
            token="info"
          />
          <Swatch
            meaning="Behind an information badge."
            name="Information tint"
            token="info-wash"
          />
          <Swatch meaning="Any one measure on a chart." name="Single series" token="data-1" />
          <Swatch meaning="New, edited, rolling out." name="Change" token="change" />
          <Swatch
            meaning="Behind a change badge or added text."
            name="Change tint"
            token="change-wash"
          />
          <Swatch
            meaning="No data, or Other in a share. Never emphasis. The absent state is an outline, not a fill."
            name="Absence"
            token="data-other"
          />
        </SwatchGrid>

        <h2 id="scales">Categories and scales</h2>
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
          <section aria-label="Categorical" className="sc-card">
            <h3 className="m-0 text-h3">Categorical</h3>
            <p className="small m-0 text-ink-muted">
              Sixteen slots. Beside health states the order is fixed:{" "}
              <code>SERIES_BESIDE_HEALTH</code>, read with <code>seriesColour(index)</code>.
            </p>
            <div className="flex flex-wrap gap-3">
              {SERIES_BESIDE_HEALTH.map((token, index) => (
                <span className="inline-flex items-center gap-1.5" key={token}>
                  <i
                    className="inline-block size-3.5"
                    style={{ background: seriesColour(index) }}
                  />
                  <span className="font-mono text-label tracking-normal text-ink-muted">
                    {token}
                  </span>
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
          <section aria-label="Sequential ramp" className="sc-card">
            <h3 className="m-0 text-h3">Sequential ramp</h3>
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

        <h2 id="where">Where each colour goes</h2>
        <GuideTable
          head={["Element", "Family", "Example", "Tokens"]}
          label="Where each colour goes"
          rows={WHERE.map(([element, family, example, tokens]) => [
            element,
            family,
            example,
            <span className="font-mono text-label tracking-normal" key="t">
              {typeof tokens === "string"
                ? tokens.split(", ").map((token, index) => (
                    <Fragment key={token}>
                      {index > 0 ? ", " : null}
                      <span className="whitespace-nowrap">{token}</span>
                    </Fragment>
                  ))
                : tokens}
            </span>,
          ])}
        />

        <h2 id="semantic">Kumo semantic tokens</h2>
        <p>
          Kumo components read these tokens, and the kit maps them onto its own. They follow the
          theme and the colour mode.
        </p>
        <SwatchGrid columns="">
          {SEMANTIC_TOKENS.map((token) => (
            <div className="sc-swatch" key={token.token}>
              <span
                aria-label={`${token.label} sample`}
                className="sc-swatch-chip"
                role="img"
                style={{ background: `var(${token.token})` }}
              />
              <div className="flex flex-col gap-0.5 px-3 py-2.5">
                <b className="text-small">{token.label}</b>
                <span className="small">{token.meaning}</span>
                <span className="font-mono text-label tracking-normal text-ink-muted">
                  <BreakableToken name={token.token} />
                </span>
              </div>
            </div>
          ))}
        </SwatchGrid>

        <h2 id="dodont">Do and don&rsquo;t</h2>
        <p>
          Each pair puts what to avoid beside what to do instead; the cards after the pairs are
          things to do. All are drawn from a surface in the kit.
        </p>
        <h3>Avoid, then do</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <DoDont
            caption="Grey makes a real measure look absent: grey is for no data and Other."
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
          <DoDont caption="One measure in data-1. From Charts, bars over time." kind="do">
            <BarChart
              columns={bars}
              height={90}
              label="Bars in data-1"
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
            caption="The health colours for busy and quiet turn volume into a verdict."
            kind="dont"
          >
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
          <DoDont caption="Intensity in the sequential ramp. From Status, activity." kind="do">
            <div className="sc-heat-row">
              {[1, 2, 2, 3, 4, 5, 5, 4, 3, 2].map((step, index) => (
                <i className={`sc-r${step}`} key={index} />
              ))}
            </div>
            <RampLegend />
          </DoDont>
        </div>
        <h3>Also do</h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <DoDont
            caption="Down is the critical health colour; the theme's accent is kept for the needs-you count. From Overview."
            kind="do"
          >
            <div className="flex flex-wrap items-center gap-2">
              <HealthBadge health="down" />
              <NeedsYouBadge />
            </div>
          </DoDont>
          <DoDont
            caption="Change in the change colour, versions in the information colour. Never health colours for a change. From Detail view."
            kind="do"
          >
            <p className="m-0">
              Reads now use the <TextRemoved>old index</TextRemoved>{" "}
              <TextAdded>new index</TextAdded>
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
            caption="The figure stays in ink; only the delta takes a colour. From Overview, figures."
            kind="do"
          >
            <div className="flex flex-col gap-1">
              <span className="sc-kpi-k">
                <WarningCircle aria-hidden={true} size={16} />
                Error rate
              </span>
              <span className="sc-kpi-v">
                0.41<span className="sc-unit">%</span>
              </span>
              <span className="sc-delta sc-d-bad whitespace-nowrap">
                <ArrowUp aria-hidden={true} size={14} />
                0.2 pt worse
              </span>
            </div>
          </DoDont>
        </div>
      </div>
      <Pager
        previous={{ href: "/guides/charts", label: "Choosing a chart" }}
        renderLink={renderRouterLink}
      />
    </Guide>
  );
}
