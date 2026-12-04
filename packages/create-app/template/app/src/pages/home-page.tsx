import { Fragment, type ReactNode } from "react";
import {
  Browser,
  BookOpen,
  CheckCircle,
  GitPullRequest,
  UserCheck,
  type Icon,
} from "@phosphor-icons/react";
import { Meter } from "@cloudflare/kumo/components/meter";
import {
  Avatar,
  ChangeBadge,
  CodeBlock,
  CountBadge,
  HealthBadge,
  InfoBadge,
  KindBadge,
  LineChart,
  PlaceMap,
  SINGLE_SERIES_COLOUR,
  StationChain,
  StatusStrip,
  type Station,
} from "@secretcity/ui";
import {
  DELIVERY_STEPS,
  KIT_CONSTRAINTS,
  KIT_STACK,
  KIT_SUMMARY,
  KIT_RULES,
  READ_FIRST,
  RULES_SOURCES,
  SKILLS,
  STARTER_PROMPTS,
  UNKNOWN_PATH_NOTE,
  type KitRule,
} from "../lib/kit-guide.ts";
import {
  HOURS,
  HUB,
  REGIONS,
  SERVICES,
  SOURCE,
  daysEnding28Nov,
  stateHistory,
  wave,
} from "../lib/pattern-samples.ts";
import { AppLink } from "../lib/router-link.tsx";
import { siteFooterColumns } from "../lib/navigation.ts";
import { BLOCK_PAGES, PATTERN_PAGES } from "../lib/site-map.ts";
import { StateBadge } from "./pattern-parts.tsx";

const STATION_ICON = { "aria-hidden": true, size: 22 } as const;

const STEP_ICONS: Readonly<Record<string, Icon>> = {
  skill: BookOpen,
  ready: CheckCircle,
  "pull-request": GitPullRequest,
  preview: Browser,
  deploy: UserCheck,
};

/**
 * The path every change takes, from `DELIVERY_STEPS`. Each station says what its step is, in the
 * same words on the figure and on the hover: the agent runs the first four (a moving beam), and
 * the last waits for a person (a still beam). Every station keeps the neutral state: a delivery
 * step is not a health reading, so no dot says healthy.
 */
const DELIVERY_PATH: readonly Station[] = DELIVERY_STEPS.map((step) => {
  const Glyph = STEP_ICONS[step.id];
  if (!Glyph) throw new Error(`No icon for the delivery step ${step.id}.`);
  const waits = step.actor === "Person";
  return {
    icon: <Glyph {...STATION_ICON} />,
    name: step.name,
    role: step.role,
    figure: step.word,
    stateWord: step.word,
    state: "none",
    beam: waits ? ("off" as const) : ("info" as const),
  };
});

/** What one pattern or building-block page answers, the file to copy and its one visual. */
interface PatternCardSpec {
  readonly question: string;
  readonly file: string;
  readonly visual: ReactNode;
}

const DAYS = daysEnding28Nov(40);

const PATTERN_CARDS: Readonly<Record<string, PatternCardSpec>> = {
  "/patterns": {
    question: "What needs me, and what is the overall state?",
    file: "apps/web/src/pages/patterns-overview-page.tsx",
    visual: (
      <div className="flex flex-col gap-1">
        <p className="label m-0">Requests</p>
        <p className="hero-number m-0">
          12.9k<span className="sc-unit">/s</span>
        </p>
      </div>
    ),
  },
  "/patterns/charts": {
    question: "Which chart shows this measure?",
    file: "apps/web/src/pages/patterns-charts-page.tsx",
    visual: (
      <LineChart
        area={true}
        height={70}
        label="Example line chart"
        labels={HOURS}
        legend={false}
        series={[{ name: "Series", colour: SINGLE_SERIES_COLOUR, values: wave(24, 10, 3, 12) }]}
        xTicks={3}
      />
    ),
  },
  "/patterns/status": {
    question: "How is each thing doing, and how has it been?",
    file: "apps/web/src/pages/patterns-status-page.tsx",
    visual: (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <b className="small">Service D</b>
          <StateBadge state="warn" />
        </div>
        <StatusStrip height={20} labels={DAYS} states={stateHistory(40, 9, { slow: 4 })} />
      </div>
    ),
  },
  "/patterns/tables": {
    question: "How do I list many things, sortable and calm?",
    file: "apps/web/src/pages/patterns-tables-page.tsx",
    visual: (
      <table className="sc-dt small">
        <tbody>
          {SERVICES.slice(0, 3).map((service) => (
            <tr key={service.name}>
              <td className="whitespace-nowrap font-semibold">{service.name}</td>
              <td className="sc-hc">
                <StateBadge state={service.state} />
              </td>
              <td className="sc-num">{service.p95 > 0 ? `${service.p95} ms` : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    ),
  },
  "/patterns/detail": {
    question: "How do I show one thing in depth?",
    file: "apps/web/src/pages/patterns-detail-page.tsx",
    visual: <Meter customValue="40%" label="Share on v5" max={100} value={40} />,
  },
  "/patterns/flows": {
    question: "Where are things, and how do they move?",
    file: "apps/web/src/pages/patterns-flows-page.tsx",
    visual: (
      <div className="mx-auto w-full max-w-72">
        <PlaceMap hub={HUB} labels={false} places={REGIONS} source={SOURCE} />
      </div>
    ),
  },
  "/patterns/components": {
    question: "Which badge, and which standard form?",
    file: "apps/web/src/pages/components-page.tsx",
    visual: (
      <div className="flex flex-wrap items-center gap-2">
        <HealthBadge health="healthy" />
        <HealthBadge health="degraded" />
        <ChangeBadge>Changed</ChangeBadge>
        <InfoBadge>Info</InfoBadge>
        <CountBadge count={12} />
      </div>
    ),
  },
  "/patterns/shell": {
    question: "What are the avatar, callout and empty state?",
    file: "apps/web/src/pages/shell-page.tsx",
    visual: (
      <div className="flex items-end gap-3">
        {([24, 32, 48] as const).map((size) => (
          <Avatar key={size} person={{ displayName: "Ada Lovelace" }} size={size} />
        ))}
      </div>
    ),
  },
  "/kumo": {
    question: "Is Kumo still themed after an upgrade?",
    file: "apps/web/src/pages/kumo-page.tsx",
    visual: <Meter customValue="74 / 100 GB" label="Quota used" max={100} value={74} />,
  },
};

const PATTERN_LIST = [...PATTERN_PAGES, ...BLOCK_PAGES];

function Section({
  children,
  id,
  lead,
  title,
}: {
  readonly children: ReactNode;
  readonly id: string;
  readonly lead?: ReactNode;
  readonly title: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className="mx-auto flex w-full max-w-[1280px] flex-col gap-4 border-t border-line px-6 py-10"
    >
      <div className="flex max-w-[70ch] flex-col gap-1">
        <h2 className="m-0 text-h2" id={id}>
          {title}
        </h2>
        {lead ? <p className="m-0 text-ink-muted">{lead}</p> : null}
      </div>
      {children}
    </section>
  );
}

function DataTable({
  children,
  className = "",
  head,
}: {
  readonly head: readonly string[];
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <div className={`sc-table-scroll border border-line ${className}`}>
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
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A path that may break after a slash or a hyphen, never inside a word. */
function BreakablePath({ path }: { readonly path: string }) {
  return (
    <>
      {path.split(/(?<=[/-])/).map((part, index) => (
        <Fragment key={index}>
          {index > 0 ? <wbr /> : null}
          {part}
        </Fragment>
      ))}
    </>
  );
}

/** What checks a rule: each baseline rule with what it really enforces, then what a person reviews. */
function RuleChecks({ rule }: { readonly rule: KitRule }) {
  return (
    <div className="flex flex-col gap-2">
      {rule.checks.map((check) => (
        <div className="flex flex-col items-start gap-1" key={check.id}>
          <KindBadge>{check.id}</KindBadge>
          <span className="small">{check.enforces}</span>
        </div>
      ))}
      {rule.review ? <p className="small m-0 text-ink-muted">{rule.review}</p> : null}
    </div>
  );
}

/**
 * Home, in the site frame: what the kit is, the rules it never breaks, how to start, the skills,
 * the pattern pages to copy, what the platform does not do and where an agent reads. Every list is
 * drawn from `kit-guide.ts` and the site map, so its counts are never typed; the same lists are
 * written into `/index.md` by the agent-docs generator.
 */
export function HomePage() {
  const footerPageCount = siteFooterColumns.reduce(
    (total, column) => total + column.links.length,
    0,
  );
  return (
    <>
      <section className="mx-auto grid w-full max-w-[1280px] grid-cols-[minmax(0,1fr)] items-center gap-8 px-6 pt-6 pb-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="flex flex-col items-start gap-4">
          <h1 className="m-0 text-h1 md:text-hero">secretcity dev kit</h1>
          <p className="m-0 max-w-[48ch] text-body text-ink">{KIT_SUMMARY}</p>
          <p className="small m-0 max-w-[60ch] text-ink-muted">{KIT_STACK}</p>
        </div>
        <div className="min-w-0">
          <StationChain label="The path every change takes" stations={DELIVERY_PATH} />
        </div>
      </section>

      <Section
        id="rules"
        lead={`${KIT_RULES.length} rules that never change. ${RULES_SOURCES}`}
        title="The rules"
      >
        <DataTable className="hidden min-[900px]:block" head={["Rule", "Checked by", "Lives in"]}>
          {KIT_RULES.map((rule) => (
            <tr key={rule.id}>
              <td>{rule.rule}</td>
              <td>
                <RuleChecks rule={rule} />
              </td>
              <td>
                <code>
                  <BreakablePath path={rule.file} />
                </code>
              </td>
            </tr>
          ))}
        </DataTable>
        <ul className="m-0 flex list-none flex-col border border-line p-0 min-[900px]:hidden">
          {KIT_RULES.map((rule) => (
            <li
              className="flex flex-col gap-3 border-b border-line p-4 last:border-b-0"
              key={rule.id}
            >
              <p className="m-0 font-semibold">{rule.rule}</p>
              <div className="flex flex-col gap-1">
                <span className="small text-ink-muted">Checked by</span>
                <RuleChecks rule={rule} />
              </div>
              <div className="flex flex-col gap-1">
                <span className="small text-ink-muted">Lives in</span>
                <code className="small break-words">
                  <BreakablePath path={rule.file} />
                </code>
              </div>
            </li>
          ))}
        </ul>
      </Section>

      <Section
        id="start"
        lead="Paste one into your coding agent. Replace what is in angle brackets."
        title="Start"
      >
        <div className="grid grid-cols-1 gap-x-6 gap-y-8 lg:grid-cols-3">
          {STARTER_PROMPTS.map((item) => (
            <div className="flex min-w-0 flex-col gap-2" key={item.id}>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="m-0 text-h3">{item.title}</h3>
                {item.skills.map((skill) => (
                  <KindBadge key={skill}>{skill}</KindBadge>
                ))}
              </div>
              <div className="flex-1 [&>.sc-codebox]:h-full">
                <CodeBlock code={item.prompt} label={item.title} language="Prompt" wrap={true} />
              </div>
            </div>
          ))}
        </div>
      </Section>

      <Section
        id="skills"
        lead={`${SKILLS.length} skills. Load the one that matches the task before you start; each has a done-check.`}
        title="Skills"
      >
        <DataTable head={["Skill", "Load it to"]}>
          {SKILLS.map((skill) => (
            <tr key={skill.name}>
              <td className="sm:whitespace-nowrap">
                <code>
                  <BreakablePath path={skill.name} />
                </code>
              </td>
              <td>{skill.loadTo}</td>
            </tr>
          ))}
        </DataTable>
      </Section>

      <Section
        id="patterns"
        lead={`${PATTERN_LIST.length} pages to copy from. Open the one that answers your question, then copy its file.`}
        title="Patterns"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {PATTERN_LIST.map((page) => {
            const card = PATTERN_CARDS[page.path];
            if (!card) throw new Error(`Home has no pattern card for ${page.path}.`);
            return (
              <AppLink
                className={`sc-card text-ink no-underline hover:border-line-strong${PATTERN_LIST.length % 2 === 1 ? " md:max-xl:last:col-span-2" : ""}`}
                href={page.path}
                key={page.path}
              >
                <div className="flex min-h-28 flex-1 flex-col justify-center overflow-hidden">
                  {card.visual}
                </div>
                <h3 className="m-0 text-h3">{page.title}</h3>
                <p className="small m-0 text-ink-muted">{card.question}</p>
                <code className="small break-words text-ink-muted">
                  <BreakablePath path={card.file} />
                </code>
              </AppLink>
            );
          })}
        </div>
        <p className="small m-0 text-ink-muted">
          The footer lists {footerPageCount} pages to open; the guides explain how to lay one out.
        </p>
      </Section>

      <Section id="limits" title="What the platform does not do">
        <dl className="m-0 grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-2">
          {KIT_CONSTRAINTS.map((item) => (
            <div className="flex flex-col gap-1" key={item.id}>
              <dt className="font-semibold">{item.title}</dt>
              <dd className="small m-0 max-w-[62ch] text-ink-muted">{item.text}</dd>
            </div>
          ))}
        </dl>
      </Section>

      <Section
        id="agents"
        lead="Markdown for every guide and pattern page, written for agents."
        title="For agents"
      >
        <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-h3">In the app</h3>
            <ul className="small m-0 flex list-none flex-col gap-1 p-0">
              <li>
                <a className="text-info-text underline underline-offset-[3px]" href="/llms.txt">
                  <code>/llms.txt</code>
                </a>
                : the index, in the llms.txt format
              </li>
              <li>
                <a
                  className="text-info-text underline underline-offset-[3px]"
                  href="/llms-full.txt"
                >
                  <code>/llms-full.txt</code>
                </a>
                : every page in one file
              </li>
              <li>
                <a className="text-info-text underline underline-offset-[3px]" href="/index.md">
                  <code>/index.md</code>
                </a>
                : this page; any other page is its path with <code>.md</code>
              </li>
              <li>{UNKNOWN_PATH_NOTE}</li>
            </ul>
          </div>
          <div className="flex flex-col gap-2">
            <h3 className="m-0 text-h3">In the repository, read first</h3>
            <ul className="small m-0 flex list-none flex-col gap-1 p-0">
              {READ_FIRST.map((item) => (
                <li key={item.file}>
                  <code>{item.file}</code>: {item.note}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>
    </>
  );
}
