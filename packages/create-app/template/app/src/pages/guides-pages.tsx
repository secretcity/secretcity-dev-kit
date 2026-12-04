import type { ReactNode } from "react";
import { ArrowRight } from "@phosphor-icons/react";
import {
  AbsentBadge,
  Callout,
  CodeBlock,
  CountBadge,
  DocsLayout,
  HealthBadge,
  LineChart,
  Pager,
  SINGLE_SERIES_COLOUR,
  StatusStrip,
  VersionBadge,
  type Crumb,
  type TocItem,
} from "@secretcity/ui";
import { guidesNavigation } from "../lib/navigation.ts";
import { GUIDE_PAGES } from "../lib/site-map.ts";
import {
  LATENCY_TARGET_MS,
  NOVEMBER,
  daysEnding28Nov,
  stateHistory,
  wave,
} from "../lib/pattern-samples.ts";
import { AppLink, renderRouterLink } from "../lib/router-link.tsx";

/**
 * The guides: the section page and its pages, in the docs layout. Long-form patterns:
 * breadcrumbs, side navigation, on-this-page, headings, lists, callouts, tables, code, figures and
 * previous and next.
 */

export const HOME: Crumb = { label: "Home", href: "/" };
export const GUIDES: Crumb = { label: "Guides", href: "/guides" };

export function Guide({
  children,
  crumbs,
  href,
  toc,
}: {
  children: ReactNode;
  crumbs: readonly Crumb[];
  href: string;
  toc: readonly TocItem[];
}) {
  return (
    <DocsLayout
      crumbs={crumbs}
      currentHref={href}
      renderLink={renderRouterLink}
      section={guidesNavigation}
      toc={toc}
    >
      {children}
    </DocsLayout>
  );
}

export function Lede({
  children,
  meta,
  title,
}: {
  children: ReactNode;
  meta?: ReactNode;
  title: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="m-0 text-h1">{title}</h1>
      <p className="m-0 max-w-[60ch] text-body text-ink-muted">{children}</p>
      {meta ? (
        <div className="small flex flex-wrap items-center gap-x-4 gap-y-2 text-ink-muted">
          {meta}
        </div>
      ) : null}
    </div>
  );
}

export function GuideTable({
  head,
  label,
  rows,
}: {
  head: readonly string[];
  /** The table's name: it is a focusable scroll region, so a keyboard can reach a wide table. */
  label: string;
  rows: readonly (readonly ReactNode[])[];
}) {
  return (
    <div
      aria-label={label}
      className="sc-table-scroll border border-line"
      role="region"
      tabIndex={0}
    >
      <table className="sc-dt">
        <thead>
          <tr>
            {head.map((cell) => (
              <th key={cell} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td key={column}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The guides the hub lists: every page of the section but the hub itself. */
const CHILD_GUIDES = GUIDE_PAGES.filter((page) => page.path !== "/guides");

/** The section page: a card per guide, listed from the site map, then the section's own short content. */
export function GuidesPage() {
  return (
    <Guide
      crumbs={[HOME, { label: "Guides" }]}
      href="/guides"
      toc={[
        { id: "the-guides", label: "The guides" },
        {
          id: "layouts",
          label: "Layouts",
          children: [
            { id: "two-frames", label: "The two frames" },
            { id: "widths", label: "Widths" },
          ],
        },
      ]}
    >
      <Lede title="Guides">
        How to build a page with the kit, from the frame down to a single figure. Start with
        layouts, then data display.
      </Lede>
      <div className="sc-prose">
        <h2 id="the-guides">The guides</h2>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {CHILD_GUIDES.map((child) => (
          <AppLink
            className="sc-card text-ink no-underline hover:border-line-strong"
            href={child.path}
            key={child.path}
          >
            <h3 className="m-0 text-h3">{child.title}</h3>
            <p className="small m-0 text-ink-muted">{child.description}</p>
          </AppLink>
        ))}
      </div>
      <div className="sc-prose">
        <h2 id="layouts">Layouts</h2>
        <p>
          Every page sits in one of two frames. The <strong>site frame</strong> carries content: a
          top bar, a side navigation, the article and its contents. The <strong>app frame</strong>{" "}
          carries data: a left rail, a 64 pixel header and footer, and the assistant dock on the
          right.
        </p>
        <h3 id="two-frames">The two frames</h3>
        <ul>
          <li>Use the site frame for guides, reference and anything read top to bottom.</li>
          <li>Use the app frame for anything a person checks, compares or acts on.</li>
          <li>
            Never mix them on one page: a dashboard does not get an on-this-page list, and a guide
            does not get a rail.
          </li>
        </ul>
        <h3 id="widths">Widths</h3>
        <p>
          Running text in a guide stops at 72 characters a line; the body sentence at the top of an
          app page holds to the 68 character measure. Data surfaces run to 1,280 pixels and then
          centre. At 375 pixels everything stacks to one column and nothing scrolls sideways; a wide
          table scrolls inside its own card.
        </p>
      </div>
    </Guide>
  );
}

const POPOVER_DAYS = daysEnding28Nov(60);

const STATE_CODE = `import { HealthBadge, VersionBadge } from "@secretcity/ui";

export function Row({ service }) {
  return (
    <>
      <HealthBadge health={service.health} />
      <VersionBadge version={service.version} />
    </>
  );
}`;

/** The sub-page: long-form prose with an information callout, a table, code and an image placeholder. */
export function GuideDataDisplayPage() {
  return (
    <Guide
      crumbs={[HOME, GUIDES, { label: "Data display" }]}
      href="/guides/data-display"
      toc={[
        { id: "summary", label: "Summary first" },
        { id: "numbers", label: "Numbers and units" },
        {
          id: "states",
          label: "States and badges",
          children: [{ id: "in-code", label: "In code" }],
        },
        { id: "popovers", label: "Popovers" },
      ]}
    >
      <Lede title="Data display">
        Show the summary first and keep the detail one step away. Every colour on a data surface
        should answer a question the reader has.
      </Lede>
      <div className="sc-prose">
        <h2 id="summary">Summary first</h2>
        <p>
          The first screen of any surface groups and summarises. A reader should see in five seconds
          whether anything needs them, and what.
        </p>
        <ol>
          <li>Put anything that needs a person at the top, in the needs-you strip.</li>
          <li>Follow with one posture banner if the overall state is not healthy.</li>
          <li>Then up to six figure tiles, then the hero visual, then groups.</li>
        </ol>
        <Callout kind="note" title="Detail lives one step away.">
          Row-level detail belongs on its own page or below the fold. A popover bridges the two: one
          or two points, never a table.
        </Callout>
        <h2 id="numbers">Numbers and units</h2>
        <p>
          Figures use tabular numerals so columns line up. The unit sits beside the figure, smaller
          and muted: <strong>238</strong> ms, <strong>12.9k</strong>/s, <strong>99.97</strong>%.
        </p>
        <ul>
          <li>Round to what a reader can act on: 238 ms, not 237.6 ms.</li>
          <li>Show a dash when there is no reading, never a zero.</li>
          <li>Times are 24-hour, local, with the zone once per page: 09:41 AEDT.</li>
        </ul>
        <h2 id="states">States and badges</h2>
        <p>
          A state is always a rounded badge with a dot: <HealthBadge health="healthy" />{" "}
          <HealthBadge health="degraded" /> <HealthBadge health="down" />{" "}
          <AbsentBadge>No data</AbsentBadge>. Counts, versions and stages are badges too, in the
          information colour: <VersionBadge version="v4" />{" "}
          <CountBadge count={3} current={true} label="open" />.
        </p>
        <GuideTable
          head={["What you show", "Pattern", "Colour"]}
          label="What to show and how"
          rows={[
            ["One number that matters", "Figure tile", "Ink figure, trend in data-1"],
            ["Whether something works", "Health badge", "The health colours"],
            ["How a measure moved", "Line or area chart", "The single-series colour"],
            ["Parts of a whole", "Stacked bars, donut", "The order beside health"],
            ["A version or a count", "Information badge", "Information tint or solid"],
            ["Something new or changed", "Change badge, marked text", "The change colour"],
            ["Nothing recorded", "Outline badge, empty cell", "Grey outline"],
          ]}
        />
        <h3 id="in-code">In code</h3>
        <p>
          Use the kit components rather than styling a span. The state names are fixed; the words
          can change.
        </p>
        <CodeBlock code={STATE_CODE} label="the state example" language="TSX" />
        <h2 id="popovers">Popovers</h2>
        <p>
          Every mark on a chart, cell in a strip and region on a map opens a popover on hover and on
          keyboard focus. It names the thing and gives one or two points.
        </p>
        <figure>
          <StatusStrip
            height={32}
            labels={POPOVER_DAYS}
            states={stateHistory(60, 14, { slow: 3, bad: 1 })}
          />
          <figcaption>
            A status strip, one cell per day. Hover or focus a cell to open its popover.
          </figcaption>
        </figure>
      </div>
      <Pager
        next={{ href: "/guides/charts", label: "Choosing a chart" }}
        previous={{ href: "/guides", label: "Guides" }}
        renderLink={renderRouterLink}
      />
    </Guide>
  );
}

const CHART_CODE = `import { LineChart, SINGLE_SERIES_COLOUR } from "@secretcity/ui";

<LineChart
  area={true}
  height={140}
  label="Example: one series in data-1"
  labels={NOVEMBER}
  legend={false}
  series={[{ name: "Items", colour: SINGLE_SERIES_COLOUR, values: items }]}
  tip={(index) => [\`Items *\${Math.round(items[index] ?? 0)}k*\`]}
  unit="k"
/>`;

/** Three services' p95 latency on one scale, for the small-multiples figure. */
const MULTIPLES = [
  { name: "Service A", values: wave(30, 190, 30, 511, { floor: 0 }) },
  { name: "Service B", values: wave(30, 230, 30, 512, { floor: 0 }) },
  { name: "Service D", values: wave(30, 320, 40, 513, { floor: 0 }) },
] as const;

/** The charts guide: a warning callout and an inline chart figure. */
export function GuideChoosingAChartPage() {
  const items = wave(30, 40, 9, 501);
  return (
    <Guide
      crumbs={[HOME, GUIDES, { label: "Choosing a chart" }]}
      href="/guides/charts"
      toc={[
        { id: "question", label: "Start from the question" },
        {
          id: "one-series",
          label: "One series, one colour",
          children: [{ id: "many-series", label: "Several series" }],
        },
        { id: "hover", label: "Detail on hover" },
        { id: "checklist", label: "Before you ship" },
      ]}
    >
      <Lede title="Choosing a chart">
        Start from the reader&rsquo;s question, not from the data. Pick the simplest form that
        answers it, then colour it by meaning.
      </Lede>
      <div className="sc-prose">
        <h2 id="question">Start from the question</h2>
        <p>
          Most surfaces ask one of six questions. The table gives the chart for each and the form to
          avoid.
        </p>
        <GuideTable
          head={["Question", "Chart", "Avoid"]}
          label="Questions and their charts"
          rows={[
            [
              "How did it change over time?",
              "Line; area for one volume",
              "Bars for more than 30 points",
            ],
            ["Which is biggest?", "Ranked horizontal bars", "Pie or donut"],
            [
              "What makes up the total?",
              "Stacked bars or area; donut for five parts or fewer",
              "More than five slices",
            ],
            [
              "Is each one within its limit?",
              "Small multiples with a dashed target",
              "Many lines on one chart",
            ],
            ["When is it busy?", "Heat grid in the sequential ramp", "Health colours as heat"],
            ["Is it up?", "Status line and strip", "A line chart of 0 and 1"],
          ]}
        />
        <h2 id="one-series">One series, one colour</h2>
        <p>
          A single measure is drawn in the single-series colour, <code>SINGLE_SERIES_COLOUR</code> (
          <code className="whitespace-nowrap">data-1</code>). It is not a state, so it never takes a
          health colour. A target is a dashed ink line; its value is written at the end, or in the
          legend or caption when the panel is small.
        </p>
        <figure>
          <LineChart
            area={true}
            height={140}
            label="Example: one series in data-1"
            labels={NOVEMBER}
            legend={false}
            series={[{ name: "Items", colour: SINGLE_SERIES_COLOUR, values: items }]}
            tip={(index) => [`Items *${Math.round(items[index] ?? 0)}k*`]}
            unit="k"
          />
          <figcaption>
            Items processed per day, November. One series in{" "}
            <code className="whitespace-nowrap">data-1</code> with a light tint under the line.
          </figcaption>
        </figure>
        <h3 id="many-series">Several series</h3>
        <p>
          Categories take the order beside health, <code>SERIES_BESIDE_HEALTH</code>: the four slots
          set beside health (<code className="whitespace-nowrap">data-1</code>,{" "}
          <code className="whitespace-nowrap">data-2</code>,{" "}
          <code className="whitespace-nowrap">data-5</code>,{" "}
          <code className="whitespace-nowrap">data-13</code>), whatever hues the theme gives them.
          Read them with <code>seriesColour(index)</code>. The health colours are never series
          colours.
        </p>
        <ul>
          <li>Two to four series on one chart; beyond that, use small multiples.</li>
          <li>Label lines directly where there is room; otherwise a legend under the chart.</li>
          <li>Keep a series&rsquo; colour the same on every chart of the page.</li>
        </ul>
        <p>
          Beyond four series, draw one panel per series on the same scale, each with its target.
        </p>
        <figure>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 sm:gap-4">
            {MULTIPLES.map((one) => (
              <LineChart
                height={100}
                key={one.name}
                label={`${one.name}: p95 latency, last 30 days`}
                labels={NOVEMBER}
                legend={false}
                series={[{ name: one.name, colour: SINGLE_SERIES_COLOUR, values: one.values }]}
                target={{
                  value: LATENCY_TARGET_MS,
                  label: `Target ${LATENCY_TARGET_MS} ms`,
                  inline: false,
                }}
                tip={(point) => [`${one.name} *${Math.round(one.values[point] ?? 0)} ms*`]}
                title={`${one.name}, p95 latency`}
                unit=" ms"
                xTicks={2}
              />
            ))}
          </div>
          <figcaption>
            Small multiples: one panel per service, the same scale. The dashed line in each is the{" "}
            {LATENCY_TARGET_MS} ms target.
          </figcaption>
        </figure>
        <Callout kind="note" title="Health colours are not categories.">
          If a reader could mistake a series for a state, change the slot.
        </Callout>
        <h2 id="hover">Detail on hover</h2>
        <p>
          Every chart carries a popover. Build it from the same data as the mark, and write it as a
          title and one or two points. The figure above is drawn with this code.
        </p>
        <CodeBlock code={CHART_CODE} label="the chart example" language="TSX" />
        <h2 id="checklist">Before you ship</h2>
        <ol>
          <li>Does the title say what the chart shows and over what period?</li>
          <li>Is every colour there because it means something?</li>
          <li>Can the chart be read without hovering?</li>
          <li>Does it hold at 375 pixels with no sideways scroll?</li>
        </ol>
        <p>
          <AppLink href="/patterns/charts">
            See every chart pattern <ArrowRight aria-hidden={true} className="inline" size={14} />
          </AppLink>
        </p>
      </div>
      <Pager
        next={{ href: "/guides/colour", label: "Colour" }}
        previous={{ href: "/guides/data-display", label: "Data display" }}
        renderLink={renderRouterLink}
      />
    </Guide>
  );
}
