import type { ReactNode } from "react";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CheckCircle,
  Info,
  Warning,
  WarningOctagon,
} from "@phosphor-icons/react";
import {
  AbsentBadge,
  HealthBadge,
  InfoBadge,
  NeedsYouBadge,
  SeverityBadge,
  type Health,
  type Severity,
} from "./badges.tsx";
import { stateColour, type MarkState } from "./chart-series.ts";
import { dataTip } from "./data-tip.tsx";
import { plainNavLink, type NavLinkRenderer } from "./nav-link.tsx";
import { Sparkline } from "./viz-charts.tsx";

/**
 * Figures, banners and status lines.
 */

/** The health of a mark state, for its badge. */
export function healthOfMark(state: MarkState): Health {
  if (state === "good") return "healthy";
  if (state === "warn") return "degraded";
  if (state === "crit") return "down";
  return "unknown";
}

// ---------- figure tile (ops: components/viz/stat-tile.tsx) ----------

/** How a figure moved, and whether that is good, bad or neither. */
export interface StatDelta {
  readonly direction: "up" | "down" | "flat";
  readonly text: string;
  /** True when the move is good, false when bad. Leave it out when the move is neither: it stays muted. */
  readonly good?: boolean;
}

/** Props for {@link StatTile}. */
export interface StatTileProps {
  readonly label: string;
  /** A Phosphor icon at 16px, `aria-hidden`. */
  readonly icon?: ReactNode;
  /** The figure, in ink. Leave it out with `inactive`. */
  readonly value?: ReactNode;
  readonly unit?: string;
  readonly delta?: StatDelta;
  /** The last readings, drawn as a blue sparkline. */
  readonly trend?: readonly number[];
  /** A 4px edge in a health colour, or information blue. The figure stays in ink. */
  readonly tone?: "good" | "warn" | "crit" | "info";
  /** One muted line under the figure: a target, a period. */
  readonly note?: ReactNode;
  /** Makes the tile a link to its detail. */
  readonly href?: string;
  /** Draws the link; pass the router's renderer so a click stays in the app. Default a plain anchor. */
  readonly renderLink?: NavLinkRenderer;
  /**
   * A tile waiting for its first reading: drawn whole and muted, with this line on what it waits
   * for. Planned is still real.
   */
  readonly inactive?: string;
  /** The landing page's large figure. */
  readonly hero?: boolean;
}

const DELTA_ICONS = { up: ArrowUp, down: ArrowDown, flat: ArrowRight } as const;

/** A figure tile: a label, one figure, its trend and what changed. */
export function StatTile({
  delta,
  hero = false,
  href,
  icon,
  inactive,
  label,
  note,
  renderLink = plainNavLink,
  tone,
  trend,
  unit,
  value,
}: StatTileProps) {
  const classes = [
    "sc-kpi",
    tone ? `sc-t-${tone}` : "",
    inactive ? "sc-inactive" : "",
    hero ? "sc-kpi-hero" : "",
  ]
    .filter(Boolean)
    .join(" ");
  const heading = (
    <span className="sc-kpi-k">
      {icon}
      {label}
    </span>
  );
  if (inactive) {
    return (
      <div className={classes}>
        {heading}
        <span className="sc-kpi-v">Waits for its first reading</span>
        <span className="sc-kpi-q">{inactive}</span>
      </div>
    );
  }
  const DeltaIcon = delta ? DELTA_ICONS[delta.direction] : null;
  const deltaClass =
    delta === undefined || delta.good === undefined || delta.direction === "flat"
      ? "sc-d-flat"
      : delta.good
        ? "sc-d-good"
        : "sc-d-bad";
  const body = (
    <>
      {heading}
      <span className="sc-kpi-vrow">
        <span className={`sc-kpi-v${tone === "crit" ? " sc-d-bad" : ""}`}>
          {value}
          {unit ? <span className="sc-unit">{unit}</span> : null}
        </span>
        {trend ? <Sparkline label={`${label}, recent trend`} points={trend} /> : null}
      </span>
      {delta && DeltaIcon ? (
        <span className={`sc-delta ${deltaClass}`}>
          <DeltaIcon aria-hidden={true} size={14} />
          {delta.text}
        </span>
      ) : null}
      {note ? <span className="sc-kpi-q">{note}</span> : null}
    </>
  );
  return href ? (
    renderLink({ className: classes, href, children: body })
  ) : (
    <div className={classes}>{body}</div>
  );
}

// ---------- posture banner (ops: components/viz/posture-banner.tsx) ----------

/** The kinds of banner: a health state, or information. Never the theme red. */
export type PostureTone = "good" | "warn" | "crit" | "info";

const POSTURE = {
  good: { Icon: CheckCircle, word: "Healthy" },
  warn: { Icon: Warning, word: "Warning" },
  crit: { Icon: WarningOctagon, word: "Critical" },
  info: { Icon: Info, word: "Information" },
} as const;

/** Props for {@link PostureBanner}. */
export interface PostureBannerProps {
  readonly tone: PostureTone;
  readonly title: ReactNode;
  readonly children?: ReactNode;
  /** The small capitals word above the title. Default: Healthy, Warning, Critical, Information. */
  readonly kicker?: string;
}

/**
 * One banner for the overall state, or a callout in a long-form page: a wash and a 4px edge in
 * the state's colour, the word, the title and one line. Critical is read out as an alert.
 */
export function PostureBanner({ children, kicker, title, tone }: PostureBannerProps) {
  const { Icon, word } = POSTURE[tone];
  return (
    <aside className={`sc-posture sc-${tone}`} role={tone === "crit" ? "alert" : "status"}>
      <Icon aria-hidden={true} className="sc-posture-ic mt-0.5 shrink-0" size={24} />
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="sc-posture-pl">{kicker ?? word}</span>
        <b>{title}</b>
        {children ? <span className="small">{children}</span> : null}
      </div>
    </aside>
  );
}

// ---------- needs-you strip (ops: command-centre/top.tsx) ----------

/** Props for {@link NeedsYouStrip}. */
export interface NeedsYouStripProps {
  /** One link per thing that waits on the person. */
  readonly items: readonly ReactNode[];
  /** An action at the right end, such as "Open all". */
  readonly action?: ReactNode;
  readonly id?: string;
}

/**
 * The top of a summary view: what waits on the person, with the one theme-red badge. When nothing
 * waits it is not drawn.
 */
export function NeedsYouStrip({ action, id, items }: NeedsYouStripProps) {
  if (items.length === 0) return null;
  return (
    <section aria-label="Needs you" className="sc-needs" id={id}>
      <NeedsYouBadge count={items.length} />
      <span className="small font-semibold">{items.length === 1 ? "Needs you" : "Need you"}</span>
      <div className="sc-needs-items">{items}</div>
      {action}
    </section>
  );
}

// ---------- strips and grids (ops: viz/activity-strip.tsx, reports/heat-grid.tsx) ----------

/** The words a strip cell's popover says for each state. */
export const DAY_STATE_WORDS: Readonly<Record<MarkState, string>> = {
  good: "Up all day",
  warn: "Slower than target for part of the day",
  crit: "Down for part of the day",
  none: "No data recorded",
};

/** Props for {@link StatusStrip}. */
export interface StatusStripProps {
  /** One state per period, oldest first. */
  readonly states: readonly MarkState[];
  /** One label per cell, for the popovers: "26 Nov". */
  readonly labels: readonly string[];
  readonly height?: number;
  /** What a cell is: "day" (default) or "hour". */
  readonly unit?: string;
  /** The popover words per state. Default {@link DAY_STATE_WORDS}. */
  readonly words?: Readonly<Record<MarkState, string>>;
  /** What the strip is of, put before each label in a popover: "Service A, 30 Oct". */
  readonly subject?: string;
}

/** History as a row of cells in health colours; no data is an outline. */
export function StatusStrip({
  height = 28,
  labels,
  states,
  subject,
  unit = "day",
  words = DAY_STATE_WORDS,
}: StatusStripProps) {
  return (
    <div
      aria-label={`${subject ? `${subject}, state` : "State"} per ${unit}, ${states.length} ${unit}s`}
      className="sc-strip"
      role="img"
      style={{ height }}
    >
      {states.map((state, index) => (
        <i
          className={`sc-c-${state}`}
          key={index}
          {...dataTip(
            subject ? `${subject}, ${labels[index] ?? ""}` : (labels[index] ?? ""),
            words[state],
          )}
        />
      ))}
    </div>
  );
}

/** One row of a {@link HeatGrid}. */
export interface HeatRow {
  readonly name: string;
  /** For a state grid: one state per cell. */
  readonly states?: readonly MarkState[];
  /** For an activity grid: one count per cell, drawn in the sequential blue ramp. */
  readonly values?: readonly number[];
}

/** Props for {@link HeatGrid}. */
export interface HeatGridProps {
  readonly rows: readonly HeatRow[];
  /** One label per column, for the popovers. */
  readonly columns: readonly string[];
  /** The labels under the grid: first, middle, last. */
  readonly axis: readonly string[];
  /** The unit of an activity value: "k items". */
  readonly unit?: string;
  /** The popover words per state, for a state grid. */
  readonly words?: Readonly<Record<MarkState, string>>;
}

const HOUR_STATE_WORDS: Readonly<Record<MarkState, string>> = {
  good: "Healthy all hour",
  warn: "Degraded for part of the hour",
  crit: "Down",
  none: "No data",
};

/** The ramp step (1 to 5, 0 for none) of a value against the largest. */
export function rampStep(value: number, max: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (value <= 0 || max <= 0) return 0;
  return Math.min(5, Math.max(1, Math.ceil((value / max) * 5))) as 1 | 2 | 3 | 4 | 5;
}

/**
 * A grid of cells: states in health colours (an hourly state grid), or counts in the sequential
 * blue ramp (activity). Intensity is never green, yellow or red.
 */
export function HeatGrid({
  axis,
  columns,
  rows,
  unit = "",
  words = HOUR_STATE_WORDS,
}: HeatGridProps) {
  const max = Math.max(0, ...rows.flatMap((row) => row.values ?? []));
  return (
    <div className="sc-heat">
      {rows.map((row) => (
        <HeatGridRow
          columns={columns}
          key={row.name}
          max={max}
          row={row}
          unit={unit}
          words={words}
        />
      ))}
      <span />
      <div className="sc-axis">
        {axis.map((label) => (
          <span key={label}>{label}</span>
        ))}
      </div>
    </div>
  );
}

/** A unit with a scale prefix joins its number ("6k items"); any other unit follows a space. */
function heatUnit(unit: string): string {
  if (!unit) return "";
  return /^[kMB]( |$)/.test(unit) ? unit : ` ${unit}`;
}

function HeatGridRow({
  columns,
  max,
  row,
  unit,
  words,
}: {
  columns: readonly string[];
  max: number;
  row: HeatRow;
  unit: string;
  words: Readonly<Record<MarkState, string>>;
}) {
  return (
    <>
      <span className="sc-heat-n">{row.name}</span>
      <div className="sc-heat-row">
        {row.states
          ? row.states.map((state, index) => (
              <i
                className={`sc-c-${state}`}
                key={index}
                {...dataTip(`${row.name}, ${columns[index] ?? ""}`, words[state])}
              />
            ))
          : (row.values ?? []).map((value, index) => (
              <i
                className={`sc-r${rampStep(value, max)}`}
                key={index}
                {...dataTip(
                  `${row.name}, ${columns[index] ?? ""}`,
                  `*${Math.round(value)}${heatUnit(unit)}*`,
                )}
              />
            ))}
      </div>
    </>
  );
}

/** The legend of the blue ramp: Fewer, five steps, More. */
export function RampLegend() {
  return (
    <span className="sc-ramp">
      Fewer
      {[1, 2, 3, 4, 5].map((step) => (
        <i className={`sc-r${step}`} key={step} />
      ))}
      More
    </span>
  );
}

// ---------- status line (ops: network-map/service-checks.tsx, viz/activity-strip.tsx) ----------

/** One row of {@link StatusLines}. */
export interface StatusLineRow {
  readonly name: string;
  /** The muted line under the name. */
  readonly detail: string;
  readonly state: MarkState;
  readonly history: readonly MarkState[];
  /** Uptime over the history, written: "99.97%". A dash when there is no data. */
  readonly uptime?: string;
  /** A measure at the right end, with its own trend: "182 ms". */
  readonly measure?: ReactNode;
}

/** Props for {@link StatusLines}. */
export interface StatusLinesProps {
  readonly rows: readonly StatusLineRow[];
  /** One label per history cell. */
  readonly labels: readonly string[];
  /** The headings; leave out to draw rows only. */
  readonly headings?: { readonly name: string; readonly history: string; readonly measure: string };
}

/**
 * Line status: one row per thing, its state in a pill in a fixed centred column, its history in a
 * strip, then uptime and a measure. Names and strips share one left edge.
 */
export function StatusLines({ headings, labels, rows }: StatusLinesProps) {
  return (
    <div>
      {headings ? (
        <div aria-hidden={true} className="sc-sline sc-sline-head">
          <span>{headings.name}</span>
          <span className="sc-sline-hc">State</span>
          <span>{headings.history}</span>
          <span className="text-right">Uptime</span>
          <span className="text-right">{headings.measure}</span>
        </div>
      ) : null}
      {rows.map((row) => (
        <div className="sc-sline" key={row.name}>
          <div className="sc-sline-nm">
            <b>{row.name}</b>
            <span>{row.detail}</span>
          </div>
          <div className="sc-sline-hc">
            {row.state === "none" ? (
              <AbsentBadge>No data</AbsentBadge>
            ) : (
              <HealthBadge health={healthOfMark(row.state)} />
            )}
          </div>
          <div className="sc-sline-strip">
            <StatusStrip height={24} labels={labels} states={row.history} subject={row.name} />
          </div>
          <div className="sc-sline-pct">{row.uptime ?? "–"}</div>
          <div className="sc-sline-lat">
            {row.measure ?? <span className="text-ink-muted">–</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------- timeline and stepper (ops: incidents/timeline.tsx, incidents/stepper.tsx) ----------

/** What kind of event a timeline entry is; its marker takes the kind's colour. */
export type TimelineKind = MarkState | "info" | "change";

/** One entry of a {@link Timeline}. */
export interface TimelineEntry {
  readonly at: string;
  readonly kind: TimelineKind;
  readonly what: ReactNode;
  readonly who?: string;
}

function timelineColour(kind: TimelineKind): string {
  if (kind === "info") return "var(--info)";
  if (kind === "change") return "var(--change)";
  return stateColour(kind);
}

/** Events in order, newest first: the time, a marker in the kind's colour, what happened and who. */
export function Timeline({ entries }: { readonly entries: readonly TimelineEntry[] }) {
  return (
    <ol className="sc-tl">
      {entries.map((entry, index) => (
        <li key={index}>
          <span className="sc-tl-at">{entry.at}</span>
          <span className="sc-tl-mark" style={{ background: timelineColour(entry.kind) }} />
          <span className="sc-tl-what">
            {entry.what}
            {entry.who ? <span>{entry.who}</span> : null}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Props for {@link Stepper}. */
export interface StepperProps {
  readonly steps: readonly string[];
  /** The index of the current step. */
  readonly current: number;
  readonly label?: string;
}

/**
 * Where a thing is in its lifecycle: done steps in the blue tint, the current step solid blue,
 * steps to come as an outline. Progress is information, not health.
 */
export function Stepper({ current, label = "Lifecycle", steps }: StepperProps) {
  return (
    <div className="sc-stepper-w">
      <ol aria-label={label} className="sc-stepper">
        {steps.map((step, index) => (
          <li aria-current={index === current ? "step" : undefined} key={step}>
            {index < current ? (
              <InfoBadge>{step}</InfoBadge>
            ) : index === current ? (
              <InfoBadge current={true}>{step}</InfoBadge>
            ) : (
              <AbsentBadge>{step}</AbsentBadge>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Props for {@link PriorityStrip}. */
export interface PriorityStripProps {
  readonly counts: Readonly<Record<Severity, number>>;
}

/** Open issues counted by priority, P1 first: the severity pill over its count. */
export function PriorityStrip({ counts }: PriorityStripProps) {
  const order: readonly Severity[] = ["P1", "P2", "P3", "P4"];
  return (
    <div className="sc-prio">
      {order.map((severity) => (
        <div key={severity}>
          <SeverityBadge severity={severity} />
          <b>{counts[severity]}</b>
        </div>
      ))}
    </div>
  );
}
