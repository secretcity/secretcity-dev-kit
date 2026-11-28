/**
 * The one place numbers are formatted (docs/design-system.md, Standard forms). `Value`,
 * `Duration`, `Time` and the count badges all come through here, so thousands, decimals and
 * units read the same in every app.
 */

/** A number and its unit are joined by a thin space: 41 ms, 2.5 Gb/s. */
export const THIN_SPACE = " ";
/** A missing reading. */
export const NO_VALUE = "–";
const MINUS = "−";

/** How {@link formatNumber} writes a number. */
export interface NumberFormatOptions {
  /** An exact number of decimal places, for a column that must line up. Default: at most one, with a trailing zero dropped. */
  readonly decimals?: number;
  /** Shorten from 1,000 up: 18.4k, 2.5M, 1.2B. Default false. */
  readonly compact?: boolean;
}

const COMPACT_STEPS = [
  { limit: 1e9, suffix: "B" },
  { limit: 1e6, suffix: "M" },
  { limit: 1e3, suffix: "k" },
] as const;

function plain(value: number, decimals: number | undefined): string {
  return new Intl.NumberFormat("en-AU", {
    minimumFractionDigits: decimals ?? 0,
    maximumFractionDigits: decimals ?? 1,
    useGrouping: true,
  }).format(value);
}

/**
 * Writes a number: thousands grouped with a comma (18,400), at most one decimal place unless
 * `decimals` fixes it, a true minus sign, and an en dash for a missing reading (`null`,
 * `undefined`, not finite). `compact` shortens from 1,000 up (18.4k).
 */
export function formatNumber(
  value: number | null | undefined,
  options: NumberFormatOptions = {},
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return NO_VALUE;
  const magnitude = Math.abs(value);
  let text = plain(magnitude, options.decimals);
  if (options.compact === true && magnitude >= 1000) {
    for (const [index, step] of COMPACT_STEPS.entries()) {
      if (magnitude < step.limit) continue;
      const scaled = plain(magnitude / step.limit, options.decimals);
      // 999,950 rounds to "1,000k": write it as the next step up, "1M".
      const larger = COMPACT_STEPS[index - 1];
      text =
        scaled.startsWith("1,000") && larger !== undefined
          ? `${plain(magnitude / larger.limit, options.decimals)}${larger.suffix}`
          : `${scaled}${step.suffix}`;
      break;
    }
  }
  const isZero = /^[0.,]+$/.test(text);
  return value < 0 && !isZero ? `${MINUS}${text}` : text;
}

/**
 * What sits between a number and its unit: nothing before a percent sign, a thin space before
 * every other unit.
 */
export function unitSeparator(unit: string): string {
  return unit === "%" ? "" : THIN_SPACE;
}

/** A number with its unit as plain text, for a title or an accessible name: "41 ms", "1.2%". */
export function formatValueText(
  value: number | null | undefined,
  unit?: string,
  options: NumberFormatOptions = {},
): string {
  const number = formatNumber(value, options);
  return unit === undefined || unit === "" || number === NO_VALUE
    ? number
    : `${number}${unitSeparator(unit)}${unit}`;
}

/** A duration as a number and a unit. */
export interface DurationParts {
  readonly value: number;
  readonly unit: "s" | "min" | "h" | "d";
}

/**
 * A duration is a value: seconds under two minutes (88 s), minutes under two hours (4 min), hours
 * under two days, then days. Rounded down; a negative duration is zero. A duration that is not a
 * number (`null`, `undefined`, NaN, infinite) is a missing reading and returns `null`: it is never
 * written as "0 s".
 */
export function durationParts(seconds: number | null | undefined): DurationParts | null {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return null;
  const whole = Math.max(0, Math.floor(seconds));
  if (whole < 120) return { value: whole, unit: "s" };
  if (whole < 7200) return { value: Math.floor(whole / 60), unit: "min" };
  if (whole < 172_800) return { value: Math.floor(whole / 3600), unit: "h" };
  return { value: Math.floor(whole / 86_400), unit: "d" };
}

/** A duration as plain text: "88 s", "4 min"; an en dash for a missing reading. */
export function formatDuration(seconds: number | null | undefined): string {
  const parts = durationParts(seconds);
  return parts === null ? NO_VALUE : formatValueText(parts.value, parts.unit);
}
