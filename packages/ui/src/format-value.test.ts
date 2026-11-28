import { expect, test } from "vite-plus/test";
import {
  durationParts,
  formatDuration,
  formatNumber,
  formatValueText,
  NO_VALUE,
  THIN_SPACE,
  unitSeparator,
} from "./format-value.ts";

test("thousands are grouped with a comma", () => {
  expect(formatNumber(0)).toBe("0");
  expect(formatNumber(41)).toBe("41");
  expect(formatNumber(999)).toBe("999");
  expect(formatNumber(18_400)).toBe("18,400");
  expect(formatNumber(1_234_567)).toBe("1,234,567");
});

test("at most one decimal place by default, and a trailing zero is dropped", () => {
  expect(formatNumber(2.5)).toBe("2.5");
  expect(formatNumber(2.54)).toBe("2.5");
  expect(formatNumber(2.56)).toBe("2.6");
  expect(formatNumber(2.0)).toBe("2");
  expect(formatNumber(1234.56)).toBe("1,234.6");
});

test("decimals fixes the number of places, so a column lines up", () => {
  expect(formatNumber(2, { decimals: 2 })).toBe("2.00");
  expect(formatNumber(2.456, { decimals: 2 })).toBe("2.46");
  expect(formatNumber(1234.5, { decimals: 0 })).toBe("1,235");
});

test("compact shortens from 1,000 up and leaves smaller numbers alone", () => {
  expect(formatNumber(999, { compact: true })).toBe("999");
  expect(formatNumber(1000, { compact: true })).toBe("1k");
  expect(formatNumber(18_400, { compact: true })).toBe("18.4k");
  expect(formatNumber(2_500_000, { compact: true })).toBe("2.5M");
  expect(formatNumber(1_200_000_000, { compact: true })).toBe("1.2B");
  expect(formatNumber(18_400, { compact: true, decimals: 2 })).toBe("18.40k");
});

test("compact never writes 1,000 of a step: it moves up to the next one", () => {
  expect(formatNumber(999_949, { compact: true })).toBe("999.9k");
  expect(formatNumber(999_950, { compact: true })).toBe("1M");
  expect(formatNumber(999_999_999, { compact: true })).toBe("1B");
});

test("a negative number takes a true minus sign, and a rounded zero takes none", () => {
  expect(formatNumber(-41)).toBe("−41");
  expect(formatNumber(-18_400, { compact: true })).toBe("−18.4k");
  expect(formatNumber(-0.04)).toBe("0");
  expect(formatNumber(-0)).toBe("0");
});

test("a missing reading is an en dash, with no unit", () => {
  for (const missing of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(formatNumber(missing)).toBe(NO_VALUE);
    expect(formatValueText(missing, "ms")).toBe(NO_VALUE);
  }
});

test("a unit follows a thin space, except the percent sign", () => {
  expect(THIN_SPACE).toBe(" ");
  expect(unitSeparator("ms")).toBe(THIN_SPACE);
  expect(unitSeparator("%")).toBe("");
  expect(formatValueText(41, "ms")).toBe("41 ms");
  expect(formatValueText(2.5, "Gb/s")).toBe("2.5 Gb/s");
  expect(formatValueText(1.2, "%")).toBe("1.2%");
  expect(formatValueText(18_400, undefined, { compact: true })).toBe("18.4k");
});

test("a duration is seconds under two minutes, minutes under two hours, hours under two days, then days", () => {
  expect(durationParts(0)).toEqual({ value: 0, unit: "s" });
  expect(durationParts(88)).toEqual({ value: 88, unit: "s" });
  expect(durationParts(119.9)).toEqual({ value: 119, unit: "s" });
  expect(durationParts(120)).toEqual({ value: 2, unit: "min" });
  expect(durationParts(299)).toEqual({ value: 4, unit: "min" });
  expect(durationParts(7199)).toEqual({ value: 119, unit: "min" });
  expect(durationParts(7200)).toEqual({ value: 2, unit: "h" });
  expect(durationParts(172_799)).toEqual({ value: 47, unit: "h" });
  expect(durationParts(172_800)).toEqual({ value: 2, unit: "d" });
  expect(durationParts(-5)).toEqual({ value: 0, unit: "s" });
  expect(formatDuration(88)).toBe("88 s");
  expect(formatDuration(240)).toBe("4 min");
});

test("a duration that is not a number is a missing reading, never 0 s", () => {
  for (const missing of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) {
    expect(durationParts(missing)).toBeNull();
    expect(formatDuration(missing)).toBe(NO_VALUE);
  }
  expect(formatDuration(-5)).toBe("0\u2009s");
});
