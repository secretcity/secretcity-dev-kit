import type { ReactNode } from "react";
import { ArrowRight } from "@phosphor-icons/react";
import {
  AbsentBadge,
  ChangeBadge,
  CodeBlock,
  CountBadge,
  DocsLayout,
  HealthBadge,
  ImagePlaceholder,
  InfoBadge,
  LineChart,
  Pager,
  PostureBanner,
  SINGLE_SERIES_COLOUR,
  VersionBadge,
  type Crumb,
  type TocItem,
} from "@secretcity/ui";
import { guidesNavigation } from "../lib/navigation.ts";
import { NOVEMBER, wave } from "../lib/pattern-samples.ts";
import { AppLink, renderRouterLink } from "../lib/router-link.tsx";

/**
 * The guides: a section page, a sub-page and a sub-sub-page in the docs layout. Long-form patterns:
 * breadcrumbs, side navigation, on-this-page, headings, lists, callouts, tables, code, figures and
 * previous and next.
 */

const HOME: Crumb = { label: "Home", href: "/" };
const GUIDES: Crumb = { label: "Guides", href: "/guides" };
const DATA_DISPLAY: Crumb = { label: "Data display", href: "/guides/data-display" };

function Guide({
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

function Lede({ children, meta, title }: { children: ReactNode; meta: ReactNode; title: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="m-0 text-[26px] leading-8 font-extrabold tracking-tight md:text-[32px] md:leading-[38px]">
        {title}
      </h1>
      <p className="m-0 max-w-[60ch] text-[17px] leading-[27px] text-ink-muted">{children}</p>
      <div className="small flex flex-wrap items-center gap-x-4 gap-y-2 text-ink-muted">{meta}</div>
    </div>
  );
}

function GuideTable({
  head,
  rows,
}: {
  head: readonly string[];
  rows: readonly (readonly string[])[];
}) {
  return (
    <div className="sc-table-scroll border border-line">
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
          {rows.map((row) => (
            <tr key={row[0]}>
              {row.map((cell, index) => (
                <td key={index}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const SECTION_CHILDREN = [
  {
    title: "Data display",
    href: "/guides/data-display",
    text: "Figures, charts, status, tables and popovers: what to use when.",
    pages: 2,
  },
  {
    title: "Colour",
    href: "/colour",
    text: "Theme colours against the information palette, with do and don't.",
    pages: 1,
  },
  {
    title: "Kumo components",
    href: "/kumo",
    text: "Every Kumo component in place, themed by the kit.",
    pages: 6,
  },
] as const;

/** The section page: child-page cards with counts, then the section's own short content. */
export function GuidesPage() {
  return (
    <Guide
      crumbs={[HOME, { label: "Guides" }]}
      href="/guides"
      toc={[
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
      <Lede
        meta={
          <>
            <span>3 sections</span>
            <span>·</span>
            <span>9 pages</span>
            <span>·</span>
            <span>Updated 28 Nov 2026</span>
          </>
        }
        title="Guides"
      >
        How to build a page with the kit, from the frame down to a single figure. Start with
        layouts, then data display.
      </Lede>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {SECTION_CHILDREN.map((child) => (
          <AppLink
            className="sc-card text-ink no-underline hover:border-line-strong"
            href={child.href}
            key={child.href}
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="m-0 text-h3">{child.title}</h2>
              <CountBadge count={child.pages} label={child.pages === 1 ? "page" : "pages"} />
            </div>
            <p className="small m-0 text-ink-muted">{child.text}</p>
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
          Text stops at 72 characters a line. Data surfaces run to 1,280 pixels and then centre. At
          375 pixels everything stacks to one column and nothing scrolls sideways; a wide table
          scrolls inside its own card.
        </p>
      </div>
    </Guide>
  );
}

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
      <Lede
        meta={
          <>
            <InfoBadge>Data display</InfoBadge>
            <span>8 minute read</span>
            <span>·</span>
            <span>Updated 28 Nov 2026</span>
          </>
        }
        title="Data display"
      >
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
        <PostureBanner kicker="Note" title="Detail lives one step away." tone="info">
          Row-level detail belongs on its own page or below the fold. A popover bridges the two: one
          or two points, never a table.
        </PostureBanner>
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
          <AbsentBadge>No data</AbsentBadge>. Counts, versions and stages are badges too, in blue:{" "}
          <VersionBadge version="v4" /> <CountBadge count={3} current={true} label="open" />.
        </p>
        <GuideTable
          head={["What you show", "Pattern", "Colour"]}
          rows={[
            ["One number that matters", "Figure tile", "Ink figure, blue trend"],
            ["Whether something works", "Health badge", "Green, yellow, red"],
            ["How a measure moved", "Line or area chart", "Blue"],
            ["Parts of a whole", "Stacked bars, donut", "The order beside health"],
            ["A version or a count", "Information badge", "Blue tint or solid"],
            ["Something new or changed", "Change badge, marked text", "Violet"],
            ["Nothing recorded", "Outline badge, empty cell", "Grey outline"],
          ]}
        />
        <h3 id="in-code">In code</h3>
        <p>
          Use the kit components rather than styling a span. The state names are fixed; the words
          can change.
        </p>
        <CodeBlock code={STATE_CODE} language="TSX" />
        <h2 id="popovers">Popovers</h2>
        <p>
          Every mark on a chart, cell in a strip and region on a map opens a popover on hover and on
          keyboard focus. It names the thing and gives one or two points.
        </p>
        <ImagePlaceholder caption="A status line with its popover open on one day." />
      </div>
      <Pager
        next={{ href: "/guides/data-display/choosing-a-chart", label: "Choosing a chart" }}
        previous={{ href: "/guides", label: "Guides" }}
        renderLink={renderRouterLink}
      />
    </Guide>
  );
}

const CHART_CODE = `import { LineChart, SINGLE_SERIES_COLOUR } from "@secretcity/ui";

<LineChart
  label="Items processed per day"
  labels={days}
  series={[{ name: "Items", colour: SINGLE_SERIES_COLOUR, values }]}
  target={{ value: 300, label: "Target 300 ms" }}
  tip={(index) => [\`Items *\${values[index]}k*\`]}
/>`;

/** The sub-sub-page: four-deep breadcrumbs, a warning callout and an inline chart figure. */
export function GuideChoosingAChartPage() {
  const items = wave(30, 40, 9, 501);
  return (
    <Guide
      crumbs={[HOME, GUIDES, DATA_DISPLAY, { label: "Choosing a chart" }]}
      href="/guides/data-display/choosing-a-chart"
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
      <Lede
        meta={
          <>
            <InfoBadge>Data display</InfoBadge>
            <ChangeBadge>Updated</ChangeBadge>
            <span>6 minute read</span>
          </>
        }
        title="Choosing a chart"
      >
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
            ["When is it busy?", "Heat grid in the blue ramp", "Green to red heat"],
            ["Is it up?", "Status line and strip", "A line chart of 0 and 1"],
          ]}
        />
        <h2 id="one-series">One series, one colour</h2>
        <p>
          A single measure is drawn in blue, <code>SINGLE_SERIES_COLOUR</code> (<code>data-1</code>
          ). It is not a state, so it is never green; it is not a warning, so it is never red. A
          target is a dashed ink line with its value written at the end.
        </p>
        <figure>
          <LineChart
            area={true}
            height={140}
            label="Example: one series in blue"
            labels={NOVEMBER}
            legend={false}
            series={[{ name: "Items", colour: SINGLE_SERIES_COLOUR, values: items }]}
            tip={(index) => [`Items *${Math.round(items[index] ?? 0)}k*`]}
            unit="k"
          />
          <figcaption>
            Items processed per day, November. One series in blue with a 12% wash.
          </figcaption>
        </figure>
        <h3 id="many-series">Several series</h3>
        <p>
          Categories take the order beside health, <code>SERIES_BESIDE_HEALTH</code>: blue, orange,
          pink, plum (<code>data-1</code>, <code>data-2</code>, <code>data-5</code>,{" "}
          <code>data-13</code>). Read them with <code>seriesColour(index)</code>. Green, yellow and
          red are never series colours.
        </p>
        <ul>
          <li>Two to four series on one chart; beyond that, use small multiples.</li>
          <li>Label lines directly where there is room; otherwise a legend under the chart.</li>
          <li>Keep a series&rsquo; colour the same on every chart of the page.</li>
        </ul>
        <PostureBanner title="Health colours are not categories." tone="warn">
          If a reader could mistake a series for a state, change the slot.
        </PostureBanner>
        <h2 id="hover">Detail on hover</h2>
        <p>
          Every chart carries a popover. Build it from the same data as the mark, and write it as a
          title and one or two points.
        </p>
        <CodeBlock code={CHART_CODE} language="TSX" />
        <h2 id="checklist">Before you ship</h2>
        <ol>
          <li>Does the title say what the chart shows and over what period?</li>
          <li>Is every colour there because it means something?</li>
          <li>Can the chart be read without hovering?</li>
          <li>Does it hold at 375 pixels with no sideways scroll?</li>
        </ol>
        <ImagePlaceholder caption="Small multiples: one panel per service, the same scale, a dashed target in each." />
        <p>
          <AppLink href="/patterns/charts">
            See every chart pattern <ArrowRight aria-hidden={true} className="inline" size={14} />
          </AppLink>
        </p>
      </div>
      <Pager
        previous={{ href: "/guides/data-display", label: "Data display" }}
        renderLink={renderRouterLink}
      />
    </Guide>
  );
}
