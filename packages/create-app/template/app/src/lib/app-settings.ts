import { APP_NAME } from "../brand.ts";

/** Application themes supported by the app theme editor. */
export const APP_THEME_PRESETS = ["secretcity", "kumo"] as const;

/** Per-user color modes supported by the profile menu. */
export const APP_COLOR_MODES = ["system", "light", "dark"] as const;

/** One supported application theme. */
export type AppThemePreset = (typeof APP_THEME_PRESETS)[number];

/** One supported per-user color mode. */
export type AppColorMode = (typeof APP_COLOR_MODES)[number];

/** App-wide brand and appearance settings stored for each deployment namespace. */
export interface AppSettings {
  readonly applicationTitle: string;
  readonly applicationLogoUrl: string;
  readonly themePreset: AppThemePreset;
}

/** Default color preference used by new app-user profiles. */
export const DEFAULT_APP_COLOR_MODE: AppColorMode = "system";

/** Default app branding and secretcity theme used before a setting is stored. */
export const DEFAULT_APP_SETTINGS: AppSettings = {
  applicationTitle: APP_NAME,
  applicationLogoUrl: "",
  themePreset: "secretcity",
};

/** Failure reasons returned when persisted or remote app settings are malformed. */
export type ParseAppSettingsError =
  | "not-an-object"
  | "invalid-title"
  | "invalid-logo-url"
  | "invalid-theme";

/** Result of parsing app branding and theme settings received from D1 or HTTP. */
export type ParseAppSettingsResult =
  | { readonly ok: true; readonly value: AppSettings }
  | { readonly ok: false; readonly reason: ParseAppSettingsError };

function isAppSettingsRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isAppThemePreset(value: unknown): value is AppThemePreset {
  return APP_THEME_PRESETS.some((preset) => preset === value);
}

/** Parses a per-user color mode value received from D1, HTTP, or a form control. */
export function parseAppColorMode(value: unknown): AppColorMode | undefined {
  return APP_COLOR_MODES.find((colorMode) => colorMode === value);
}

function isSafeApplicationLogoPath(value: string): boolean {
  if (value.length === 0) return true;
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /%(?:2f|5c)/i.test(value)
  ) {
    return false;
  }

  try {
    return new URL(value, "https://app-logo.invalid").origin === "https://app-logo.invalid";
  } catch {
    return false;
  }
}

/** Parses app title, same-origin logo path, and a supported app theme. */
export function parseAppSettings(value: unknown): ParseAppSettingsResult {
  if (!isAppSettingsRecord(value)) return { ok: false, reason: "not-an-object" };

  const applicationTitle = value.applicationTitle;
  const applicationLogoUrl = value.applicationLogoUrl;
  const themePreset = value.themePreset;

  if (
    typeof applicationTitle !== "string" ||
    applicationTitle.trim().length === 0 ||
    applicationTitle.trim().length > 80
  ) {
    return { ok: false, reason: "invalid-title" };
  }
  if (
    typeof applicationLogoUrl !== "string" ||
    applicationLogoUrl.trim().length > 240 ||
    !isSafeApplicationLogoPath(applicationLogoUrl.trim())
  ) {
    return { ok: false, reason: "invalid-logo-url" };
  }
  if (!isAppThemePreset(themePreset)) return { ok: false, reason: "invalid-theme" };

  return {
    ok: true,
    value: {
      applicationTitle: applicationTitle.trim(),
      applicationLogoUrl: applicationLogoUrl.trim(),
      themePreset,
    },
  };
}

/**
 * Where the assistant panel's on/off came from. `code`: `service.yaml` `frame.assistant.enabled`
 * sets it, and the admin switch is locked. `admin`: an admin set the switch. `default`: neither
 * has, and the panel is on.
 */
export type AssistantSettingSource = "code" | "admin" | "default";

/** Whether the assistant panel is drawn for this app, and why. */
export interface AssistantSetting {
  readonly enabled: boolean;
  readonly source: AssistantSettingSource;
}

/** The panel is on until code or an admin turns it off. With no address set it shows "Not connected". */
export const DEFAULT_ASSISTANT_ENABLED = true;

/**
 * Decides the assistant panel's setting. Code wins: a boolean from `service.yaml` locks the panel
 * whatever the admin stored. Otherwise the admin's stored switch, and otherwise the default (on).
 */
export function resolveAssistantSetting(
  enabledInCode: boolean | null,
  storedByAdmin: boolean | null,
): AssistantSetting {
  if (enabledInCode !== null) return { enabled: enabledInCode, source: "code" };
  if (storedByAdmin !== null) return { enabled: storedByAdmin, source: "admin" };
  return { enabled: DEFAULT_ASSISTANT_ENABLED, source: "default" };
}

/** The assistant setting as the app reads it before the Worker answers: the code's, else the default. */
export function initialAssistantSetting(enabledInCode: boolean | null): AssistantSetting {
  return resolveAssistantSetting(enabledInCode, null);
}

/** Failure reasons for an assistant setting received over HTTP. */
export type ParseAssistantSettingError = "not-an-object" | "invalid-enabled" | "invalid-source";

/** Parses the assistant setting the Worker returns (`/api/app/assistant`). */
export function parseAssistantSetting(
  value: unknown,
):
  | { readonly ok: true; readonly value: AssistantSetting }
  | { readonly ok: false; readonly reason: ParseAssistantSettingError } {
  if (!isAppSettingsRecord(value)) return { ok: false, reason: "not-an-object" };
  if (typeof value.enabled !== "boolean") return { ok: false, reason: "invalid-enabled" };
  const source = value.source;
  if (source !== "code" && source !== "admin" && source !== "default") {
    return { ok: false, reason: "invalid-source" };
  }
  return { ok: true, value: { enabled: value.enabled, source } };
}

/** Parses an admin's request to switch the panel (`PUT /api/admin/assistant`): `{ enabled: boolean }` and nothing else. */
export function parseAssistantSwitchRequest(value: unknown): boolean | undefined {
  if (!isAppSettingsRecord(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 1 || keys[0] !== "enabled") return undefined;
  return typeof value.enabled === "boolean" ? value.enabled : undefined;
}
