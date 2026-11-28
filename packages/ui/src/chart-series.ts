import type { ColorTokenName } from "./color-tokens.ts";

/**
 * The categorical order for a chart that sits beside health states: blue, orange, pink, plum
 * (`data-1`, `data-2`, `data-5`, `data-13`). The other early slots read as green, yellow or red,
 * which on a data surface mean health, so they are skipped. A design decision of 28 Nov 2026.
 *
 * - One series is always `data-1`, blue.
 * - Two to four categories take this order, in this order, and keep their slot on every chart of
 *   the page. Past four, use small multiples or fold the tail into Other (`data-other`).
 * - Green, yellow and red (`data-good`, `data-warning`, `data-serious`, `data-critical`) are never
 *   series colours; the theme red is never on data at all.
 */
export const SERIES_BESIDE_HEALTH = ["data-1", "data-2", "data-5", "data-13"] as const;

/** One token of {@link SERIES_BESIDE_HEALTH}. */
export type SeriesToken = (typeof SERIES_BESIDE_HEALTH)[number];

/** The health colours. They mean good and bad now, and are never a series. */
export const HEALTH_COLOUR_TOKENS = [
  "data-good",
  "data-warning",
  "data-serious",
  "data-critical",
] as const satisfies readonly ColorTokenName[];

/** Tokens that may never colour a chart series: the health colours and the theme red. */
export const NEVER_A_SERIES: readonly ColorTokenName[] = [
  ...HEALTH_COLOUR_TOKENS,
  "red",
  "red-text",
];

/**
 * The CSS colour of the series at `index` (0-based) in the order beside health states:
 * `var(--data-1)` for the first. Past the fourth it is `var(--data-other)`: fold the rest into
 * Other rather than reach for another hue.
 */
export function seriesColour(index: number): string {
  const token = Number.isInteger(index) && index >= 0 ? SERIES_BESIDE_HEALTH[index] : undefined;
  return `var(--${token ?? "data-other"})`;
}

/** The colour of a single measure on a chart, a sparkline or a meter: `data-1`, blue. */
export const SINGLE_SERIES_COLOUR = "var(--data-1)";

/** The colour for a health state on a mark, a strip cell or a station: green, yellow, red, or an outline grey. */
export type MarkState = "good" | "warn" | "crit" | "none";

/** The CSS colour of a health state on a mark. `none` is the absent outline grey. */
export function stateColour(state: MarkState): string {
  if (state === "good") return "var(--data-good)";
  if (state === "warn") return "var(--data-warning)";
  if (state === "crit") return "var(--data-critical)";
  return "var(--line-strong)";
}
