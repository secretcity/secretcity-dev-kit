import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "vite-plus/test";
import { readThemeTokens, themeIds } from "./theme-files.ts";

const kit = readThemeTokens("secretcity");
const names = (tokens: { name: string }[]) => tokens.map((token) => token.name);

test("the kit ships its own theme, secretcity", () => {
  expect(themeIds()).toContain("secretcity");
});

// A theme may add tokens; it may not leave out one the kit's components read.
describe.each(themeIds())("the %s theme folder", (theme) => {
  const tokens = readThemeTokens(theme);
  const dir = new URL(`../themes/${theme}/`, import.meta.url);

  test("has a label, the name labels such as the admin theme switch show", () => {
    expect(typeof tokens.label === "string" && tokens.label.trim() !== "").toBe(true);
  });

  test("defines every colour token the kit's theme defines", () => {
    const missing = names(kit.color.tokens).filter(
      (name) => !names(tokens.color.tokens).includes(name),
    );
    expect(missing).toEqual([]);
  });

  test("defines every type, spacing, radius, stroke and layout group the kit's theme defines", () => {
    for (const group of ["type", "spacing", "radius", "stroke", "layout"]) {
      expect(tokens[group], group).toBeDefined();
    }
  });

  test("has a README that says what the theme is and who owns its marks", () => {
    const readme = new URL("README.md", dir);
    expect(existsSync(readme)).toBe(true);
    expect(readFileSync(readme, "utf8")).toMatch(/^## Marks$/m);
  });

  test("keeps any theme.css to design-system variables: no colour values of its own", () => {
    const css = new URL("theme.css", dir);
    if (!existsSync(css)) return;
    expect(readFileSync(css, "utf8")).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});
