/**
 * Scale and label helpers shared by the charts: a round axis maximum, compact figures and evenly
 * spaced tick indices.
 */

const NICE_STEPS = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] as const;

/** The smallest round number at or above `max` (1, 1.2, 1.5, 2, 2.5 ... times a power of ten). */
export function niceCeiling(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of NICE_STEPS) {
    if (step * power >= max) return step * power;
  }
  return 10 * power;
}

const QUARTER_STEPS = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10] as const;

/**
 * An axis maximum whose four ticks (a quarter, a half, three quarters, the top) are all round:
 * the quarter is 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten, so 15 GB of data gets an
 * axis of 5, 10, 15 and 20, never 4, 8, 11 and 15.
 */
export function axisCeiling(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 4;
  const quarter = max / 4;
  const power = 10 ** Math.floor(Math.log10(quarter));
  for (const step of QUARTER_STEPS) {
    if (step * power >= quarter * (1 - 1e-9)) return Number((step * power * 4).toPrecision(12));
  }
  return 40 * power;
}

/** The decimal places (0 to 2) the four ticks of an axis ending at `max` need to be exact. */
export function tickDecimals(max: number): number {
  const ticks = [0.25, 0.5, 0.75, 1].map((share) => max * share);
  for (const places of [0, 1, 2]) {
    if (ticks.every((tick) => Math.abs(tick - Number(tick.toFixed(places))) < 1e-9)) return places;
  }
  return 2;
}

/**
 * A figure written short: 1.4M, 412k, 2.7k, 238. Values under 1,000 keep `decimals` places.
 */
export function compactFigure(value: number, decimals = 0): string {
  const size = Math.abs(value);
  if (size >= 1_000_000) return `${trimZero((value / 1_000_000).toFixed(1))}M`;
  if (size >= 10_000) return `${(value / 1000).toFixed(0)}k`;
  if (size >= 1000) return `${trimZero((value / 1000).toFixed(1))}k`;
  return value.toFixed(decimals);
}

function trimZero(text: string): string {
  return text.endsWith(".0") ? text.slice(0, -2) : text;
}

/** `count` indices spread evenly from 0 to `length - 1`, first and last included. */
export function tickIndices(length: number, count: number): number[] {
  if (length <= 0) return [];
  if (length === 1 || count <= 1) return [0];
  const ticks = Math.min(count, length);
  return Array.from({ length: ticks }, (_, k) => Math.round((k * (length - 1)) / (ticks - 1)));
}
