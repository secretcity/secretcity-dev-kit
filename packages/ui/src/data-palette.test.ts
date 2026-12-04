import { expect, test } from "vite-plus/test";
import { colorToken, MAX_SERIES, palette, slotFor } from "./data-palette.ts";

// The series come from the selected theme's tokens, so the test reads them through the tokens rather
// than pinning one theme's hex: an app on another theme (an overlay's) passes the same test.
test("data tokens resolve per mode, and sequential ramps flip their anchor in dark", () => {
  for (const dark of [false, true]) {
    expect(palette.series(1, dark)).toMatch(/^#[0-9a-f]{6}$/i);
    expect(palette.series(1, dark)).toBe(colorToken("data-1", dark));
  }
  expect(palette.seq("blue", 100, true)).toBe(palette.seq("blue", 900, false));
});

test("brand red is never a chart colour", () => {
  const brandRed = colorToken("red", false);
  const colours = [
    ...Array.from({ length: 16 }, (_, index) => palette.series(index + 1, false)),
    palette.good(false),
    palette.critical(false),
    palette.other(false),
  ];
  expect(colours).not.toContain(brandRed);
});

test("series slots outside 1-16 fall back to data-other instead of cycling", () => {
  expect(palette.series(17, false)).toBe(palette.other(false));
  expect(palette.series(0, true)).toBe(palette.other(true));
});

test("slots follow the entity, not its rank, and fold the tail past MAX_SERIES", () => {
  const slot = slotFor(["Cash", "Equity", "Property"]);
  expect(slot("Equity")).toBe(2);
  expect(slot("Unknown")).toBeNull();
  const many = Array.from({ length: MAX_SERIES + 2 }, (_, index) => `k${index}`);
  expect(slotFor(many)(`k${MAX_SERIES - 1}`)).toBe(MAX_SERIES);
  expect(slotFor(many)(`k${MAX_SERIES}`)).toBeNull();
});
