/** The themes the kit ships; the Kumo pages show each of them. */
export const APP_THEME_PRESETS = ["secretcity", "kumo"] as const;

/** The colour modes a person can pick. */
export const APP_COLOR_MODES = ["system", "light", "dark"] as const;

/** One shipped theme. */
export type AppThemePreset = (typeof APP_THEME_PRESETS)[number];

/** One colour mode. */
export type AppColorMode = (typeof APP_COLOR_MODES)[number];
