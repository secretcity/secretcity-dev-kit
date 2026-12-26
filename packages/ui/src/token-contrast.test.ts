import { describe, expect, test } from "vite-plus/test";
import { type ColorTokenName } from "./color-tokens.ts";
import { BADGE_LOOKS } from "./badges.tsx";
import { contrastRatio } from "./contrast.ts";
import { readThemeColours, themeIds } from "./theme-files.ts";

const MODES = ["light", "dark"] as const;
type Mode = (typeof MODES)[number];

/** Every surface text can sit on: the page ground, the card, the inset and the frame's chrome. */
const SURFACES: readonly ColorTokenName[] = ["bg", "surface", "surface-raised", "chrome"];

/** Text on a surface: ink, muted ink and red text (links, errors) on every surface. */
const surfaceTextPairs: readonly (readonly [ColorTokenName, ColorTokenName])[] = [
  ...SURFACES.flatMap((surface) => [
    ["ink", surface] as const,
    ["ink-muted", surface] as const,
    ["red-text", surface] as const,
  ]),
  ["red-text", "red-wash"],
  ...(["reading-surface", "reading-plot", "reading-wash"] as const).flatMap((surface) =>
    (
      [
        "reading-ink",
        "reading-muted",
        "reading-selected",
        "reading-focus",
        "reading-good",
        "reading-warning",
        "reading-fault",
      ] as const
    ).map((fg) => [fg, surface] as const),
  ),
  // Added text: ink on the change tint.
  ["ink", "change-wash"],
  ["on-red", "red"],
  ["on-inverse", "inverse"],
];

function printTable(title: string, rows: readonly (readonly [string, number, number])[]): void {
  const width = Math.max(...rows.map(([label]) => label.length));
  const lines = rows.map(
    ([label, light, dark]) =>
      `  ${label.padEnd(width)}  light ${light.toFixed(2).padStart(5)}  dark ${dark.toFixed(2).padStart(5)}`,
  );
  console.log(`${title}\n${lines.join("\n")}`);
}

// Every theme folder meets the same accessibility floor, so a theme is tested by being added.
describe.each(themeIds())("the %s theme", (theme) => {
  const colours = readThemeColours(theme);
  const contrast = (foreground: ColorTokenName, ground: ColorTokenName, mode: Mode): number =>
    contrastRatio(colours[foreground][mode], colours[ground][mode]);

  test("text on every surface meets 4.5:1 in both modes, the design-system accessibility floor", () => {
    const rows = surfaceTextPairs.map(
      ([foreground, ground]) =>
        [
          `${foreground} on ${ground}`,
          contrast(foreground, ground, "light"),
          contrast(foreground, ground, "dark"),
        ] as const,
    );
    printTable("Contrast of text on surfaces (minimum 4.5)", rows);
    for (const [label, light, dark] of rows) {
      expect(light, `${label}, light`).toBeGreaterThanOrEqual(4.5);
      expect(dark, `${label}, dark`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("every badge's text meets 4.5:1 on its fill in both modes", () => {
    const rows = Object.entries(BADGE_LOOKS).map(
      ([badge, look]) =>
        [
          `${badge}: ${look.text} on ${look.fill}`,
          contrast(look.text, look.fill, "light"),
          contrast(look.text, look.fill, "dark"),
        ] as const,
    );
    expect(rows.length).toBe(17);
    printTable("Contrast of badge text on its fill (minimum 4.5)", rows);
    for (const [label, light, dark] of rows) {
      expect(light, `${label}, light`).toBeGreaterThanOrEqual(4.5);
      expect(dark, `${label}, dark`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("text on the good green, data-on-fill, meets 4.5:1 in both modes", () => {
    for (const mode of MODES) {
      expect(contrast("data-on-fill", "data-good", mode)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test.each(MODES)("control edges in %s mode meet 3:1 on every surface", (mode) => {
    for (const surface of SURFACES) {
      expect(
        contrast("line-strong", surface, mode),
        `line-strong on ${surface}`,
      ).toBeGreaterThanOrEqual(3);
    }
  });
});

// The kit's own theme: values its design rules pin.
describe("the secretcity theme", () => {
  const COLOR_TOKENS = readThemeColours("secretcity");
  const contrast = (foreground: ColorTokenName, ground: ColorTokenName, mode: Mode): number =>
    contrastRatio(COLOR_TOKENS[foreground][mode], COLOR_TOKENS[ground][mode]);

  test("white text would fail on the good green, which is why it carries dark text", () => {
    for (const mode of MODES) expect(contrast("on-red", "data-good", mode)).toBeLessThan(4.5);
  });

  test("the light theme is inverted: content sits on white, the brightest surface", () => {
    const luminanceOrder = (["bg", "surface-raised", "surface"] as const).map((name) =>
      contrastRatio(COLOR_TOKENS[name].light, "#000000"),
    );
    expect(luminanceOrder).toEqual([...luminanceOrder].sort((a, b) => a - b));
    expect(COLOR_TOKENS.surface.light).toBe("#ffffff");
    expect(contrast("surface", "bg", "light")).toBeGreaterThan(1.15);
  });

  test("the dark surfaces are the ones the design system had before 13 Nov 2026", () => {
    expect(COLOR_TOKENS.bg.dark).toBe("#000000");
    expect(COLOR_TOKENS.surface.dark).toBe("#111111");
    expect(COLOR_TOKENS["surface-raised"].dark).toBe("#1e1e1e");
    expect(COLOR_TOKENS.chrome.dark).toBe(COLOR_TOKENS.bg.dark);
    expect(COLOR_TOKENS.line.dark).toBe("#2e2e2e");
  });
});
