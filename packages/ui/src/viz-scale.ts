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
