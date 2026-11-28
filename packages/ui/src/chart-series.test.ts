import { expect, test } from "vite-plus/test";
import {
  HEALTH_COLOUR_TOKENS,
  NEVER_A_SERIES,
  SERIES_BESIDE_HEALTH,
  SINGLE_SERIES_COLOUR,
  seriesColour,
  stateColour,
} from "./chart-series.ts";
import { COLOR_TOKENS } from "./color-tokens.ts";

test("the order beside health is blue, orange, pink, plum: data-1, data-2, data-5, data-13", () => {
  expect(SERIES_BESIDE_HEALTH).toEqual(["data-1", "data-2", "data-5", "data-13"]);
  expect([0, 1, 2, 3].map(seriesColour)).toEqual([
    "var(--data-1)",
    "var(--data-2)",
    "var(--data-5)",
    "var(--data-13)",
  ]);
});

test("one series is data-1, blue", () => {
  expect(SINGLE_SERIES_COLOUR).toBe("var(--data-1)");
  expect(seriesColour(0)).toBe(SINGLE_SERIES_COLOUR);
});

test("past the fourth series, and for a bad index, the colour is Other, never another hue", () => {
  expect(seriesColour(4)).toBe("var(--data-other)");
  expect(seriesColour(-1)).toBe("var(--data-other)");
  expect(seriesColour(1.5)).toBe("var(--data-other)");
});

test("green, yellow, red and the theme red are never a series colour", () => {
  for (const token of SERIES_BESIDE_HEALTH) expect(NEVER_A_SERIES).not.toContain(token);
  for (const token of [...HEALTH_COLOUR_TOKENS, "red"]) expect(NEVER_A_SERIES).toContain(token);
});

test("every series token exists in the design system and differs from every health colour in both modes", () => {
  for (const token of SERIES_BESIDE_HEALTH) {
    expect(token in COLOR_TOKENS).toBe(true);
    for (const health of HEALTH_COLOUR_TOKENS) {
      expect(COLOR_TOKENS[token].light).not.toBe(COLOR_TOKENS[health].light);
      expect(COLOR_TOKENS[token].dark).not.toBe(COLOR_TOKENS[health].dark);
    }
  }
});

test("a mark's state takes the health colours, and no data is the absent outline grey", () => {
  expect(stateColour("good")).toBe("var(--data-good)");
  expect(stateColour("warn")).toBe("var(--data-warning)");
  expect(stateColour("crit")).toBe("var(--data-critical)");
  expect(stateColour("none")).toBe("var(--line-strong)");
});
