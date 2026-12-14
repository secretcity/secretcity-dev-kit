import type { ReactNode } from "react";
import {
  ArrowRight,
  BookOpen,
  CheckCircle,
  Clock,
  HardDrives,
  Palette,
  Pulse,
  SquaresFour,
} from "@phosphor-icons/react";
import {
  CodeBlock,
  HealthBadge,
  InfoBadge,
  LineChart,
  SINGLE_SERIES_COLOUR,
  Sparkline,
  StatTile,
  StatusStrip,
  DottedGlobe,
  PlaceMap,
} from "@secretcity/ui";
import { AppLink, AppLinkButton } from "../lib/router-link.tsx";
import {
  GLOBE_PLACES,
  HOURS,
  HUB,
  REGIONS,
  SOURCE,
  daysEnding28Nov,
  stateHistory,
  wave,
} from "../lib/pattern-samples.ts";
import { StateBadge } from "./pattern-parts.tsx";

const ICON = { "aria-hidden": true, size: 16 } as const;

const PRINCIPLES = [
  [
    "Summary first",
    "The default view groups and summarises. Detail sits one click or one hover away.",
  ],
  [
    "Colour means something",
    "Green, yellow and red for health; blue for information; violet for change; grey only for absence.",
  ],
  ["Red is for you", "The brand red marks what needs a person. It never colours data."],
  [
    "Planned is still real",
    "A part waiting for data is drawn whole and muted, with one line on what it waits for.",
  ],
] as const;

const ENTRIES = [
  {
    Icon: BookOpen,
    title: "Guides",
    text: "How to lay out a page, choose a chart and write for it.",
    href: "/guides",
  },
  {
    Icon: SquaresFour,
    title: "Overview dashboard",
    text: "The patterns working together on one screen.",
    href: "/patterns",
  },
  {
    Icon: Palette,
    title: "Colour",
    text: "Theme colours against the information palette, with do and don't.",
    href: "/colour",
  },
  {
    Icon: HardDrives,
    title: "Detail view",
    text: "One thing in depth: figures, charts, lifecycle and history.",
    href: "/patterns/services/service-a",
  },
] as const;

const START_CODE = `# Start an app from the kit
vp create app -- --name my-app --tile m --description "One line"
# Add a page: copy the pattern page that answers your question
cp apps/reference/src/pages/patterns-overview-page.tsx apps/web/src/app/pages/my-page.tsx`;

function Swatches({ tokens }: { readonly tokens: readonly string[] }) {
  return (
    <div className="sc-ramprow h-7">
      {tokens.map((token) => (
        <i
          key={token}
          style={{ background: `var(--${token})`, boxShadow: "inset 0 0 0 1px var(--line)" }}
        />
      ))}
    </div>
  );
}

function PatternFamily({
  children,
  href,
  text,
  title,
}: {
  href: string;
  title: string;
  text: string;
  children: ReactNode;
}) {
  return (
    <AppLink className="sc-card text-ink no-underline hover:border-line-strong" href={href}>
      <div className="flex min-h-24 flex-col justify-center">{children}</div>
      <h3 className="m-0 text-h3">{title}</h3>
      <p className="small m-0 text-ink-muted">{text}</p>
      <span className="small inline-flex items-center gap-1 font-semibold">
        See the pattern <ArrowRight aria-hidden={true} size={14} />
      </span>
    </AppLink>
  );
}

/**
 * The kit's landing page in the site frame: the hero with the dotted globe and three floating
 * figures, the four principles, the six pattern families and where to start. The data is a
 * neutral sample.
 */
export function LandingPage({ applicationTitle }: { readonly applicationTitle: string }) {
  const days = daysEnding28Nov(40);
  return (
    <>
      <section className="mx-auto flex max-w-[1280px] flex-col gap-4 px-6 pt-14 pb-6">
        <div className="flex max-w-[760px] flex-col items-start gap-4">
          <InfoBadge>{applicationTitle}</InfoBadge>
          <h1 className="m-0 text-[32px] leading-9 font-extrabold tracking-tight md:text-[44px] md:leading-[48px]">
            Clear, calm data surfaces, built the same way every time.
          </h1>
          <p className="m-0 max-w-[60ch] text-[17px] leading-[27px] text-ink-muted">
            The kit sets the patterns for every app: black and white chrome, one red for what needs
            you, and an information palette where every colour means something.
          </p>
          <div className="flex flex-wrap gap-3">
            <AppLinkButton href="/patterns" variant="primary">
              Open the patterns
            </AppLinkButton>
            <AppLinkButton href="/guides" variant="secondary">
              Read the guides
            </AppLinkButton>
            <AppLinkButton href="/colour" variant="ghost">
              How colour works
            </AppLinkButton>
          </div>
        </div>
        <div className="sc-hero mt-4">
          <div className="mx-auto max-w-[600px] px-6 pt-14 pb-6 md:pt-6">
            <DottedGlobe
              centre={{ lon: 60, lat: 28 }}
              label="Globe of the sample regions: bubbles sized by requests in the last 24 hours, the hub as a diamond."
              places={GLOBE_PLACES}
              valueWord="requests, last 24 hours"
            />
          </div>
          <div className="sc-hero-float" style={{ left: 20, top: 20 }}>
            <p className="label m-0">Requests</p>
            <div className="flex items-center gap-3">
              <span className="text-[26px] leading-8 font-bold sc-tab">
                12.9k<span className="sc-unit">/s</span>
              </span>
              <Sparkline
                height={26}
                label="Requests, last 24 hours"
                points={wave(24, 12, 2, 1)}
                width={80}
              />
            </div>
            <span className="small text-ink-muted">4% on yesterday</span>
          </div>
          <div className="sc-hero-float" style={{ right: 20, top: 20, minWidth: 220 }}>
            <p className="label m-0 mb-1.5">Service status</p>
            <div className="flex flex-wrap gap-1.5">
              <HealthBadge health="healthy" label="9" />
              <HealthBadge health="degraded" label="1" />
              <HealthBadge health="down" label="1" />
            </div>
          </div>
          <div className="sc-hero-float" style={{ right: 20, bottom: 20, width: 300 }}>
            <div className="mb-1.5 flex items-center justify-between">
              <b className="small">Service A</b>
              <StateBadge state="good" />
            </div>
            <StatusStrip
              height={18}
              labels={days.slice(-30)}
              states={stateHistory(30, 4, { slow: 1 })}
            />
            <div className="sc-axis">
              <span>30 days ago</span>
              <span>Today</span>
            </div>
          </div>
          <div className="sc-hero-narrow grid-cols-1 gap-3 p-3 sm:grid-cols-2">
            <StatTile
              delta={{ direction: "up", text: "4% on yesterday" }}
              icon={<Pulse {...ICON} />}
              label="Requests"
              trend={wave(24, 12, 2, 1)}
              unit="/s"
              value="12.9k"
            />
            <StatTile
              icon={<CheckCircle {...ICON} />}
              label="Services healthy"
              note="1 degraded, 1 down"
              unit=" of 12"
              value="9"
            />
          </div>
        </div>
      </section>
      <section className="border-y border-line bg-surface">
        <div className="mx-auto grid max-w-[1280px] gap-6 px-6 py-10 [grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))]">
          {PRINCIPLES.map(([title, text], index) => (
            <div className="flex flex-col gap-2" key={title}>
              <span className="label">0{index + 1}</span>
              <h2 className="m-0 text-h3">{title}</h2>
              <p className="small m-0 text-ink-muted">{text}</p>
            </div>
          ))}
        </div>
      </section>
      <section className="mx-auto flex max-w-[1280px] flex-col gap-4 px-6 py-10">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="m-0 text-h2">What the patterns are</h2>
          <p className="small m-0 text-ink-muted">
            Six families, one design. Each opens a working surface.
          </p>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          <PatternFamily
            href="/patterns"
            text="Figure tiles: a label, one figure, its trend and what changed."
            title="Figures"
          >
            <StatTile
              delta={{ direction: "down", text: "12 ms faster", good: true }}
              icon={<Clock {...ICON} />}
              label="p95 latency"
              trend={wave(24, 240, 30, 2)}
              unit="ms"
              value="238"
            />
          </PatternFamily>
          <PatternFamily
            href="/patterns/charts"
            text="Line, area, bar, stacked and small multiples, each with detail on hover."
            title="Charts"
          >
            <LineChart
              area={true}
              height={70}
              label="Example line chart"
              labels={HOURS}
              legend={false}
              series={[
                { name: "Series", colour: SINGLE_SERIES_COLOUR, values: wave(24, 10, 3, 12) },
              ]}
              xTicks={3}
            />
          </PatternFamily>
          <PatternFamily
            href="/patterns/status"
            text="One row per thing: its state in a badge, its history in a strip."
            title="Status lines"
          >
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <b className="small">Service D</b>
                <StateBadge state="warn" />
              </div>
              <StatusStrip height={20} labels={days} states={stateHistory(40, 9, { slow: 4 })} />
            </div>
          </PatternFamily>
          <PatternFamily
            href="/patterns/services"
            text="Dense and sortable, with the state in a fixed centred column."
            title="Tables"
          >
            <table className="sc-dt text-[13px]">
              <tbody>
                {(
                  [
                    ["Service A", "good", "182 ms"],
                    ["Service D", "warn", "412 ms"],
                    ["Service G", "crit", "–"],
                  ] as const
                ).map(([name, state, value]) => (
                  <tr key={name}>
                    <td className="whitespace-nowrap font-semibold">{name}</td>
                    <td className="sc-hc">
                      <StateBadge state={state} />
                    </td>
                    <td className="sc-num">{value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </PatternFamily>
          <PatternFamily
            href="/patterns/flows"
            text="Where things are and how they move: a map for place, a pipeline for sequence."
            title="Flows and maps"
          >
            <PlaceMap hub={HUB} labels={false} places={REGIONS} source={SOURCE} />
          </PatternFamily>
          <PatternFamily
            href="/colour"
            text="Chrome in black and white; meaning in health, blue, violet and the categorical order."
            title="Colour"
          >
            <div className="flex flex-col gap-2">
              <Swatches tokens={["inverse", "surface", "bg", "red"]} />
              <Swatches
                tokens={[
                  "data-good",
                  "data-warning",
                  "data-critical",
                  "info",
                  "change",
                  "data-2",
                  "data-5",
                ]}
              />
            </div>
          </PatternFamily>
        </div>
      </section>
      <section className="mx-auto flex max-w-[1280px] flex-col gap-4 px-6 py-10">
        <h2 className="m-0 text-h2">Where to start</h2>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {ENTRIES.map(({ Icon, href, text, title }) => (
              <AppLink
                className="sc-card text-ink no-underline hover:border-line-strong"
                href={href}
                key={href}
              >
                <span className="sc-mark size-9">
                  <Icon aria-hidden={true} size={20} />
                </span>
                <h3 className="m-0 text-h3">{title}</h3>
                <p className="small m-0 text-ink-muted">{text}</p>
              </AppLink>
            ))}
          </div>
          <div className="flex flex-col gap-3">
            <h3 className="m-0 text-h3">Start building</h3>
            <CodeBlock code={START_CODE} language="Terminal" />
            <p className="small m-0 text-ink-muted">
              The <code>new-app</code> and <code>add-page</code> skills in the kit walk through both
              steps.
            </p>
          </div>
        </div>
      </section>
    </>
  );
}
