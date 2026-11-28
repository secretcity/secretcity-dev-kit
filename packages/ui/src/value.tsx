import {
  durationParts,
  formatNumber,
  formatValueText,
  NO_VALUE,
  unitSeparator,
  type NumberFormatOptions,
} from "./format-value.ts";

/** Props for {@link Value}. */
export interface ValueProps extends NumberFormatOptions {
  /** The reading. `null` or `undefined` is a missing reading and renders an en dash. */
  readonly value: number | null | undefined;
  /** The unit, as written: `ms`, `Gb/s`, `%`, `ports`. */
  readonly unit?: string;
}

/**
 * A measured value in its one form: the number in semibold tabular figures, then the unit, smaller
 * and muted, after a thin space (41 ms, 18.4k, 2.5 Gb/s). No box and no colour. In a table it goes
 * in a right-aligned cell.
 */
export function Value({ compact, decimals, unit, value }: ValueProps) {
  const options: NumberFormatOptions = {
    ...(compact === undefined ? {} : { compact }),
    ...(decimals === undefined ? {} : { decimals }),
  };
  const number = formatNumber(value, options);
  const showUnit = unit !== undefined && unit !== "" && number !== NO_VALUE;
  return (
    <span
      className="font-semibold whitespace-nowrap text-ink tabular-nums"
      data-standard-form="value"
      title={formatValueText(value, unit, options)}
    >
      {number}
      {showUnit ? (
        <span className="text-[0.92em] font-normal text-ink-muted">
          {unitSeparator(unit)}
          {unit}
        </span>
      ) : null}
    </span>
  );
}

/** Props for {@link Duration}. */
export interface DurationProps {
  /** The length of time, in seconds. `null`, `undefined` or not a number is a missing reading. */
  readonly seconds: number | null | undefined;
}

/** A duration is a value: 88 s, 4 min, 5 h, 3 d. A missing reading is an en dash, never "0 s". */
export function Duration({ seconds }: DurationProps) {
  const parts = durationParts(seconds);
  return parts === null ? <Value value={null} /> : <Value unit={parts.unit} value={parts.value} />;
}
