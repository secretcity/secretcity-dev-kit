import type { AppColorMode, AppSettings } from "./app-settings.ts";

/** The effective light/dark mode resolved for the current application user. */
export type EffectiveAppColorMode = "light" | "dark";

/** App theme and effective color mode applied to the document root. */
export interface AppAppearance {
  readonly themePreset: AppSettings["themePreset"];
  readonly colorMode: EffectiveAppColorMode;
}

/** Resolves the selected user color mode against the operating-system preference. */
export function resolveAppAppearance(
  settings: AppSettings,
  colorMode: AppColorMode,
  systemPrefersDark: boolean,
): AppAppearance {
  return {
    themePreset: settings.themePreset,
    colorMode: colorMode === "system" ? (systemPrefersDark ? "dark" : "light") : colorMode,
  };
}
