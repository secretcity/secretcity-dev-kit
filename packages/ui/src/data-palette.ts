import { COLOR_TOKENS, type ColorTokenName } from "./color-tokens.ts";

type SequentialHue = "blue" | "teal" | "violet" | "orange" | "magenta" | "green" | "red" | "gray";

/** Resolves a design-system colour token for light or dark mode. */
export function colorToken(name: ColorTokenName, dark: boolean): string {
  const token = COLOR_TOKENS[name];
  return dark ? token.dark : token.light;
}

function dataToken(name: string, dark: boolean): string {
  if (!(name in COLOR_TOKENS)) throw new Error(`Unknown data token: ${name}`);
  return colorToken(name as ColorTokenName, dark);
}

/**
 * Chart colours from the design system's `data-*` palette, for canvas charts that cannot read CSS
 * variables. Chrome (text, grid, gaps) stays ink, ink-muted, line and surface; brand red is never
 * a series.
 *
 * - `series(slot)`: categorical identity, slots 1-16 in a fixed order. Give each entity a stable
 *   slot with `slotFor` so filtering never repaints the survivors; past 12, fold into `other`.
 * - `good`, `critical`, `direction`: reserved for good and bad, always shown with a sign and label.
 * - `other`: the Other bucket and muted series. `seq` for magnitude, `divMid` for a baseline.
 */
export const palette = {
  series: (slot: number, dark: boolean) =>
    Number.isInteger(slot) && slot >= 1 && slot <= 16
      ? dataToken(`data-${slot}`, dark)
      : colorToken("data-other", dark),
  good: (dark: boolean) => colorToken("data-good", dark),
  critical: (dark: boolean) => colorToken("data-critical", dark),
  direction: (up: boolean, dark: boolean) => colorToken(up ? "data-good" : "data-critical", dark),
  other: (dark: boolean) => colorToken("data-other", dark),
  seq: (
    hue: SequentialHue,
    step: 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900,
    dark: boolean,
  ) => dataToken(`data-seq-${hue}-${step}`, dark),
  divMid: (dark: boolean) => colorToken("data-div-mid", dark),
  ink: (dark: boolean) => colorToken("ink", dark),
  inkMuted: (dark: boolean) => colorToken("ink-muted", dark),
  surface: (dark: boolean) => colorToken("surface", dark),
  line: (dark: boolean) => colorToken("line", dark),
};

/** Most series a categorical chart shows before the tail folds into Other. */
export const MAX_SERIES = 12;

/**
 * Returns a stable slot (1-based) per entity key, in the order of `keys`: a fixed order such as an
 * enum or creation order, never a value ranking. Keys past MAX_SERIES get `null`: fold them into
 * Other.
 */
export function slotFor(keys: readonly string[]): (key: string) => number | null {
  const slots = new Map(keys.map((key, index) => [key, index + 1] as const));
  return (key) => {
    const slot = slots.get(key);
    return slot !== undefined && slot <= MAX_SERIES ? slot : null;
  };
}
