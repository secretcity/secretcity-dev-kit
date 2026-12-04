import { Fragment, type CSSProperties, type ReactNode } from "react";
import { SINGLE_SERIES_COLOUR, stateColour } from "./chart-series.ts";
import { dataTip } from "./data-tip.tsx";
import { axisCeiling, compactFigure, tickDecimals, tickIndices } from "./viz-scale.ts";

/**
 * The chart patterns.
 *
 * Colours come in as CSS colours, normally `seriesColour(i)` or `SINGLE_SERIES_COLOUR` from
 * `chart-series.ts`: one measure is blue, categories take the order beside health, and green,
 * yellow and red are kept for states. Axis labels are HTML above their gridlines, so they stay
 * readable at any width while the plot stretches.
 */

// ---------- sparkline (ops: components/viz/sparkline.tsx) ----------

/** Props for {@link Sparkline}. */
export interface SparklineProps {
  readonly points: readonly number[];
  /** What the line shows, read out in place of the drawing: "Requests, last 24 hours". */
  readonly label: string;
  readonly colour?: string;
  readonly width?: number;
  readonly height?: number;
}

/** A small trend line with a 12 percent wash under it and a dot on the latest value. */
export function Sparkline({
  colour = SINGLE_SERIES_COLOUR,
  height = 28,
  label,
  points,
  width = 96,
}: SparklineProps) {
  if (points.length < 2) return null;
  const pad = 2;
  const low = Math.min(...points);
  const span = Math.max(...points) - low || 1;
  const step = (width - pad * 2) / (points.length - 1);
  const coords = points.map(
    (value, index) =>
      [pad + index * step, pad + (height - pad * 2) * (1 - (value - low) / span)] as const,
  );
  const line = coords
    .map(([x, y], index) => `${index === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`)
    .join(" ");
  const [lastX, lastY] = coords.at(-1) ?? [0, 0];
  return (
    <svg
      aria-label={label}
      className="sc-spark"
      height={height}
      role="img"
      viewBox={`0 0 ${width} ${height}`}
      width={width}
    >
      <path
        d={`${line} L${lastX.toFixed(1)} ${height} L${pad} ${height} Z`}
        fill={colour}
        opacity={0.12}
      />
      <path
        d={line}
        fill="none"
        stroke={colour}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
      />
      <circle
        cx={lastX}
        cy={lastY}
        fill="var(--surface)"
        r={2.5}
        stroke={colour}
        strokeWidth={1.5}
      />
    </svg>
  );
}

// ---------- shared axis ----------

function Grid({ max, unit, decimals = 0 }: { max: number; unit: string; decimals?: number }) {
  // Ticks are exact: a decimal shows when the quarter needs one (0.4, 0.8, 1.2, 1.6).
  const places = Math.max(decimals, tickDecimals(max));
  return (
    <>
      {[0.25, 0.5, 0.75, 1].map((share) => {
        const top = `${((1 - share) * 100).toFixed(2)}%`;
        return (
          <Fragment key={share}>
            <div className="sc-gl" style={{ top }} />
            <div className="sc-yl" style={{ top }}>
              {compactFigure(max * share, places)}
              {unit}
            </div>
          </Fragment>
        );
      })}
      <div className="sc-gl sc-base" style={{ top: "100%" }} />
    </>
  );
}

function XLabels({ labels, ticks }: { labels: readonly string[]; ticks: number }) {
  return (
    <div aria-hidden={true} className="sc-xl">
      {tickIndices(labels.length, ticks).map((index) => (
        <span key={index}>{labels[index]}</span>
      ))}
    </div>
  );
}

// ---------- line and area (ops: command-centre/charts.tsx TrendLine) ----------

/** One line on a {@link LineChart}. */
export interface LineSeries {
  readonly name: string;
  readonly colour: string;
  readonly values: readonly number[];
  /** A dashed line: a second cut of the same measure (p50 beside p95), same colour. */
  readonly dashed?: boolean;
}

/** A target or limit drawn as a dashed ink line with its words at the right end. */
export interface ChartTarget {
  readonly value: number;
  readonly label: string;
  /** Print the words on the plot (default). False draws the dashed line only: the legend or the caption names it. */
  readonly inline?: boolean;
}

/** Props for {@link LineChart}. */
export interface LineChartProps {
  readonly series: readonly LineSeries[];
  /** One label per point, for the axis and the popovers. */
  readonly labels: readonly string[];
  /** What the chart shows, read out in place of the drawing. */
  readonly label: string;
  readonly height?: number;
  /** A visible title above the plot, for one panel of several. */
  readonly title?: string;
  /** Written after each axis figure: "k", " ms". */
  readonly unit?: string;
  readonly target?: ChartTarget;
  /** A 12 percent wash under each line. */
  readonly area?: boolean;
  /** Stack the series as parts of a whole. */
  readonly stacked?: boolean;
  readonly legend?: boolean;
  /** How many x-axis labels to show, first and last included. Default 5. */
  readonly xTicks?: number;
  /** Decimal places on the axis. */
  readonly decimals?: number;
  /** The popover for point `index`: its points after the label, `*figure*` in ink. */
  readonly tip?: (index: number) => readonly string[];
}

const W = 1000;

/** A line or area chart: one blue line, several categorical lines, or a stacked area. */
export function LineChart({
  area = false,
  decimals = 0,
  height = 220,
  label,
  labels,
  legend = true,
  series,
  stacked = false,
  target,
  tip,
  title,
  unit = "",
  xTicks = 5,
}: LineChartProps) {
  const count = labels.length;
  const tops: number[][] = [];
  if (stacked) {
    let running = Array.from({ length: count }, () => 0);
    for (const one of series) {
      running = running.map((sum, index) => sum + (one.values[index] ?? 0));
      tops.push(running);
    }
  }
  const highest = stacked
    ? Math.max(...(tops.at(-1) ?? [0]))
    : Math.max(...series.flatMap((one) => one.values), target?.value ?? 0);
  const max = axisCeiling(highest * 1.08);
  const x = (index: number) => (count > 1 ? (index * W) / (count - 1) : 0);
  const y = (value: number) => height - (value / max) * height;
  const pathOf = (values: readonly number[]) =>
    values
      .map(
        (value, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`,
      )
      .join(" ");

  const marks: ReactNode[] = [];
  if (stacked) {
    let below = Array.from({ length: count }, () => 0);
    series.forEach((one, layer) => {
      const top = tops[layer] ?? [];
      const up = pathOf(top);
      const down = below
        .map((_, index) => count - 1 - index)
        .map((index) => `L${x(index).toFixed(1)} ${y(below[index] ?? 0).toFixed(1)}`)
        .join(" ");
      marks.push(
        <path d={`${up} ${down} Z`} fill={one.colour} key={`a${one.name}`} opacity={0.9} />,
      );
      marks.push(
        <path
          d={up}
          fill="none"
          key={`l${one.name}`}
          stroke="var(--surface)"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
        />,
      );
      below = top;
    });
  } else {
    for (const one of series) {
      const d = pathOf(one.values);
      if (area) {
        marks.push(
          <path
            d={`${d} L${W} ${height} L0 ${height} Z`}
            fill={one.colour}
            key={`a${one.name}`}
            opacity={0.12}
          />,
        );
      }
      marks.push(
        <path
          d={d}
          fill="none"
          key={`l${one.name}`}
          stroke={one.colour}
          strokeDasharray={one.dashed ? "5 5" : undefined}
          strokeLinejoin="round"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />,
      );
    }
  }

  return (
    <figure aria-label={label} className="sc-chart" role="img">
      {title ? <p className="sc-chart-title">{title}</p> : null}
      <div className="sc-plot" style={{ height }}>
        <Grid decimals={decimals} max={max} unit={unit} />
        <svg
          aria-hidden={true}
          className="sc-pl"
          height={height}
          preserveAspectRatio="none"
          viewBox={`0 0 ${W} ${height}`}
        >
          {marks}
        </svg>
        {target ? (
          <div
            className="sc-thr"
            style={{ top: `${((1 - target.value / max) * 100).toFixed(2)}%` }}
          >
            {target.inline === false ? null : <span>{target.label}</span>}
          </div>
        ) : null}
        {tip ? (
          <div className="sc-hov">
            {labels.map((point, index) => (
              <span key={index} {...dataTip(point, ...tip(index))} />
            ))}
          </div>
        ) : null}
      </div>
      <XLabels labels={labels} ticks={xTicks} />
      {legend ? (
        <div className="sc-legend">
          {series.map((one) => (
            <span key={one.name}>
              <LegendKey
                colour={one.colour}
                dashed={one.dashed === true}
                line={!stacked && !area}
              />
              {one.name}
            </span>
          ))}
          {target ? (
            <span>
              <i className="sc-dash" />
              {target.label}
            </span>
          ) : null}
        </div>
      ) : null}
    </figure>
  );
}

function LegendKey({ colour, dashed, line }: { colour: string; dashed: boolean; line: boolean }) {
  if (dashed) return <i className="sc-dash" style={{ borderTopColor: colour }} />;
  return <i className={line ? "sc-ln" : undefined} style={{ background: colour }} />;
}

// ---------- bars (ops: incidents/stacked-bars.tsx) ----------

/** Props for {@link BarChart}. */
export interface BarChartProps {
  /** One column per label, each a list with one value per series (bottom first). */
  readonly columns: readonly (readonly number[])[];
  readonly labels: readonly string[];
  /** One colour and name per series. */
  readonly series: readonly { readonly name: string; readonly colour: string }[];
  readonly label: string;
  readonly height?: number;
  readonly unit?: string;
  readonly xTicks?: number;
  /** Popovers on each column: the total and the largest part. Default true. */
  readonly tips?: boolean;
}

/** Bars over time, one series or stacked parts of a whole, with the total on hover. */
export function BarChart({
  columns,
  height = 180,
  label,
  labels,
  series,
  tips = true,
  unit = "",
  xTicks = 5,
}: BarChartProps) {
  const totals = columns.map((column) => column.reduce((sum, value) => sum + value, 0));
  const max = axisCeiling(Math.max(...totals, 0) * 1.08);
  return (
    <figure aria-label={label} className="sc-chart" role="img">
      <div className="sc-plot" style={{ height }}>
        <Grid max={max} unit={unit} />
        <div className="sc-bars">
          {columns.map((column, index) => {
            const parts = column
              .map((value, slot) => ({ value, slot }))
              .filter((part) => part.value > 0);
            const tipLines =
              series.length > 1
                ? [
                    `Total *${compactFigure(totals[index] ?? 0)}${unit}*`,
                    ...parts
                      .slice(0, 1)
                      .map(
                        (part) =>
                          `${series[part.slot]?.name ?? ""} *${compactFigure(part.value)}${unit}*`,
                      ),
                  ]
                : parts.map(
                    (part) =>
                      `${series[part.slot]?.name ?? ""} *${compactFigure(part.value)}${unit}*`,
                  );
            return (
              <span
                className="sc-col"
                key={index}
                {...(tips ? dataTip(labels[index] ?? "", ...tipLines) : {})}
              >
                {parts.map((part) => (
                  <i
                    key={part.slot}
                    style={{
                      height: `${((part.value / max) * 100).toFixed(2)}%`,
                      background: series[part.slot]?.colour ?? SINGLE_SERIES_COLOUR,
                    }}
                  />
                ))}
              </span>
            );
          })}
        </div>
      </div>
      <XLabels labels={labels} ticks={xTicks} />
      {series.length > 1 ? (
        <div className="sc-legend">
          {series.map((one) => (
            <span key={one.name}>
              <i style={{ background: one.colour }} />
              {one.name}
            </span>
          ))}
        </div>
      ) : null}
    </figure>
  );
}

/** One row of {@link RankedBars}. */
export interface RankedBar {
  readonly name: string;
  readonly value: number;
}

/** Props for {@link RankedBars}. */
export interface RankedBarsProps {
  readonly rows: readonly RankedBar[];
  readonly unit?: string;
  readonly colour?: string;
  /** What the value is, for the popover: "in the last 24 hours". */
  readonly period?: string;
}

/** Horizontal bars, sorted largest first, labelled, one colour. */
export function RankedBars({
  colour = SINGLE_SERIES_COLOUR,
  period = "",
  rows,
  unit = "",
}: RankedBarsProps) {
  const max = Math.max(...rows.map((row) => row.value), 0) || 1;
  const sorted = [...rows].sort((left, right) => right.value - left.value);
  return (
    <ol className="sc-hbars">
      {sorted.map((row) => {
        const share = (row.value / max) * 100;
        return (
          <li
            key={row.name}
            {...dataTip(
              row.name,
              `*${compactFigure(row.value)}${unit}*${period ? ` ${period}` : ""}`,
              `${share.toFixed(0)}% of the largest`,
            )}
            role={undefined}
          >
            <span className="sc-nm">{row.name}</span>
            <span className="sc-tr">
              <i style={{ width: `${share.toFixed(1)}%`, background: colour }} />
            </span>
            <span className="sc-vv">
              {compactFigure(row.value)}
              {unit}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

// ---------- donut (ops: components/viz/donut-chart.tsx) ----------

/** One slice of a {@link DonutChart}. */
export interface DonutSlice {
  readonly name: string;
  readonly value: number;
  readonly colour: string;
}

/** Props for {@link DonutChart}. */
export interface DonutChartProps {
  /** Five slices at most; put the rest in an "Other" slice in `var(--data-other)`. */
  readonly slices: readonly DonutSlice[];
  /** The figure in the centre: "1.40M". */
  readonly total: string;
  /** The words under it: "requests". */
  readonly caption: string;
  readonly unit?: string;
}

/** Parts of a whole as a ring with 2 degree gaps, and a legend with each value and share. */
export function DonutChart({ caption, slices, total, unit = "" }: DonutChartProps) {
  const size = 144;
  const radius = 58;
  const stroke = 14;
  const sum = slices.reduce((all, slice) => all + slice.value, 0) || 1;
  const circumference = 2 * Math.PI * radius;
  const gap = (2 / 360) * circumference;
  let offset = 0;
  return (
    <div className="sc-donut">
      <div className="sc-ring" style={{ width: size, height: size }}>
        <svg
          aria-label={`${caption} by part`}
          height={size}
          role="img"
          viewBox={`0 0 ${size} ${size}`}
          width={size}
        >
          {slices.map((slice) => {
            const length = (slice.value / sum) * circumference;
            const drawn = Math.max(0.5, length - gap);
            const arc = (
              <circle
                cx={size / 2}
                cy={size / 2}
                fill="none"
                key={slice.name}
                r={radius}
                strokeDasharray={`${drawn.toFixed(2)} ${(circumference - drawn).toFixed(2)}`}
                strokeDashoffset={(-offset).toFixed(2)}
                strokeWidth={stroke}
                style={{ stroke: slice.colour }}
                {...dataTip(
                  slice.name,
                  `*${compactFigure(slice.value)}${unit}*, ${Math.round((slice.value / sum) * 100)}% of the total`,
                )}
              />
            );
            offset += length;
            return arc;
          })}
        </svg>
        <div className="sc-ring-c">
          <b>{total}</b>
          <span>{caption}</span>
        </div>
      </div>
      <ul>
        {slices.map((slice) => (
          <li key={slice.name}>
            <i style={{ background: slice.colour }} />
            <span className="sc-donut-n">{slice.name}</span>
            <span className="sc-donut-v">
              {compactFigure(slice.value)}
              {unit}
            </span>
            <span className="sc-donut-p">{Math.round((slice.value / sum) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- meter (ops: components/viz/usage-meter.tsx) ----------

/** Props for {@link UsageMeter}. */
export interface UsageMeterProps {
  readonly label: string;
  /** Percent, 0 to 100. */
  readonly value: number;
  /** Where yellow and red start, in percent of the bad direction. Default 70 and 90. */
  readonly thresholds?: readonly [number, number];
  /** The figure to show in place of "46%": "4.6 of 10 TB". */
  readonly figure?: string;
  /** Which end is bad: `high` for storage used, `low` for workers free. Default high. */
  readonly badWhen?: "high" | "low";
  /** Draw the fill in information blue: progress, not a health state (a rollout share). */
  readonly progress?: boolean;
}

/** The share of the meter's bad direction, used to choose its colour. */
export function meterState(
  value: number,
  thresholds: readonly [number, number] = [70, 90],
  badWhen: "high" | "low" = "high",
): "good" | "warn" | "crit" {
  const towardsBad = badWhen === "high" ? value : 100 - value;
  if (towardsBad < thresholds[0]) return "good";
  return towardsBad < thresholds[1] ? "warn" : "crit";
}

/** A meter: green, yellow or red by threshold, with ticks where the colour changes. */
export function UsageMeter({
  badWhen = "high",
  figure,
  label,
  progress = false,
  thresholds = [70, 90],
  value,
}: UsageMeterProps) {
  const clamped = Math.max(0, Math.min(100, value));
  const fill = progress ? "var(--info)" : stateColour(meterState(clamped, thresholds, badWhen));
  const shown = figure ?? `${clamped.toFixed(0)}%`;
  const suffix = progress ? "" : badWhen === "low" ? "free" : "in use";
  // The figure may already carry the word ("22% free"); say it once.
  const tipFigure = suffix && !shown.toLowerCase().includes(suffix) ? `${shown} ${suffix}` : shown;
  return (
    <div
      className="sc-meter"
      {...dataTip(
        label,
        `*${tipFigure}*`,
        progress
          ? "Progress, not a health state"
          : badWhen === "low"
            ? `Degraded below ${100 - thresholds[0]}%, critical below ${100 - thresholds[1]}%`
            : `Degraded from ${thresholds[0]}%, critical from ${thresholds[1]}%`,
      )}
    >
      <div className="sc-meter-h">
        <span>{label}</span>
        <b>{shown}</b>
      </div>
      <div className="sc-tr">
        <i style={{ width: `calc(${clamped.toFixed(1)}% + 2px)`, background: fill }} />
        {progress
          ? null
          : thresholds.map((tick) => (
              <s key={tick} style={{ left: `${badWhen === "high" ? tick : 100 - tick}%` }} />
            ))}
      </div>
    </div>
  );
}

// ---------- split bar (ops: command-centre/rows/marks.tsx SplitBar) ----------

/** One part of a {@link SplitBar}. */
export interface SplitPart {
  readonly name: string;
  readonly value: number;
  readonly colour: string;
}

/** Props for {@link SplitBar}. */
export interface SplitBarProps {
  readonly parts: readonly SplitPart[];
  /** What the split is of, for the popover title. Default "Outcome". */
  readonly title?: string;
  readonly width?: number;
}

/** Outcomes as one thin bar in parts: completed, retried, failed. */
export function SplitBar({ parts, title = "Outcome", width }: SplitBarProps) {
  const total = parts.reduce((sum, part) => sum + part.value, 0) || 1;
  const style: CSSProperties | undefined = width === undefined ? undefined : { width };
  return (
    <div
      className="sc-split"
      style={style}
      {...dataTip(
        title,
        ...parts.map((part) => `${part.name} *${((part.value / total) * 100).toFixed(1)}%*`),
      )}
    >
      {parts
        .filter((part) => part.value > 0)
        .map((part) => (
          <i key={part.name} style={{ flex: part.value, background: part.colour }} />
        ))}
    </div>
  );
}
