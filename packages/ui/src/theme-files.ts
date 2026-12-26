// Reads the theme folders for generation and tests. Both use the same compatibility defaults.
// Node only; never imported by the browser bundle.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { contrastRatio } from "./contrast.ts";
import type { ColorTokenName } from "./color-tokens.ts";

const themesDir = new URL("../themes/", import.meta.url);

type ModeValues = { light: string; dark: string };
type TokenFile = {
  color: { tokens: { name: string; value: string | ModeValues }[] };
  [group: string]: unknown;
};

/** Every theme folder that holds a tokens.json, sorted. */
export function themeIds(): string[] {
  return readdirSync(themesDir, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/tokens.json`, themesDir)),
    )
    .map((entry) => entry.name)
    .sort();
}

/** One theme's tokens.json, parsed. */
export function readThemeTokens(theme: string): TokenFile {
  return withReadingRoles(
    JSON.parse(readFileSync(new URL(`${theme}/tokens.json`, themesDir), "utf8")) as TokenFile,
  );
}

/** One theme's colours, resolved per mode, in the shape of COLOR_TOKENS. */
export function readThemeColours(theme: string): Record<ColorTokenName, ModeValues> {
  const entries = readThemeTokens(theme).color.tokens.map((token) => {
    const value =
      typeof token.value === "string" ? { light: token.value, dark: token.value } : token.value;
    return [token.name, value] as const;
  });
  return Object.fromEntries(entries) as Record<ColorTokenName, ModeValues>;
}

// A tracked 2.0 palette belongs to the app. Resolve additive roles in memory
// from that same palette, without filling in missing required 2.0 tokens.
const readingDefaults = {
  "reading-surface": "surface",
  "reading-plot": "surface-raised",
  "reading-ink": "ink",
  "reading-muted": "ink-muted",
  "reading-line": "line",
  "reading-focus": "ink",
  "reading-selected": "info-text",
  "reading-wash": "surface-raised",
  "reading-good": "data-good-text",
  "reading-warning": "ink",
  "reading-fault": "data-critical-text",
};

export function withReadingRoles(theme: TokenFile): TokenFile {
  const tokens = [...theme.color.tokens];
  for (const [name, source] of Object.entries(readingDefaults)) {
    const fallback = tokens.find((token) => token.name === source);
    if (fallback && !tokens.some((token) => token.name === name)) {
      // 2.0 only required badge text to contrast with its own fill. Preserve
      // the hue when readable on both reading surfaces, else use proven ink.
      const ink = tokens.find((token) => token.name === "ink");
      const isBadgeText = source.endsWith("-text");
      const readable =
        !isBadgeText ||
        tokens
          .filter((token) => ["surface", "surface-raised"].includes(token.name))
          .every((surface) =>
            (["light", "dark"] as const).every(
              (mode) =>
                contrastRatio(
                  typeof fallback.value === "string" ? fallback.value : fallback.value[mode],
                  typeof surface.value === "string" ? surface.value : surface.value[mode],
                ) >= 4.5,
            ),
          );
      tokens.push({ name, value: readable || !ink ? fallback.value : ink.value });
    }
  }
  return { ...theme, color: { ...theme.color, tokens } };
}
