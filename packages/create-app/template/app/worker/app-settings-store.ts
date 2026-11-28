import type { AppUserStoreResult } from "@secretcity/app-worker/directory";
import {
  DEFAULT_APP_SETTINGS,
  parseAppSettings,
  type AppSettings,
} from "../src/lib/app-settings.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Loads stored app branding and theme, falling back to the secretcity defaults. */
export async function getAppSettings(
  database: D1Database,
  deploymentKey: string,
): Promise<AppUserStoreResult<AppSettings>> {
  try {
    const result = await database
      .prepare("SELECT setting_key, setting_value FROM app_settings WHERE deployment_key = ?")
      .bind(deploymentKey)
      .all<unknown>();
    const settings: Record<string, unknown> = { ...DEFAULT_APP_SETTINGS };

    for (const row of result.results) {
      if (
        !isRecord(row) ||
        typeof row.setting_key !== "string" ||
        typeof row.setting_value !== "string"
      ) {
        return { ok: false, error: "invalid-settings-row" };
      }
      switch (row.setting_key) {
        case "application_title":
          settings.applicationTitle = row.setting_value;
          break;
        case "theme_preset":
          settings.themePreset = row.setting_value;
          break;
        case "color_mode":
          // Older app-settings rows are ignored; color mode now belongs to each app-user profile.
          break;
        default:
          return { ok: false, error: "invalid-settings-row" };
      }
    }

    const branding = await database
      .prepare("SELECT logo_url FROM app_branding WHERE deployment_key = ?")
      .bind(deploymentKey)
      .first<unknown>();
    if (branding !== null) {
      if (!isRecord(branding) || typeof branding.logo_url !== "string") {
        return { ok: false, error: "invalid-settings-row" };
      }
      settings.applicationLogoUrl = branding.logo_url;
    }

    const parsed = parseAppSettings(settings);
    return parsed.ok
      ? { ok: true, value: parsed.value }
      : { ok: false, error: "invalid-settings-row" };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/** Saves validated app settings in one D1 batch scoped to the current Preview or production. */
export async function saveAppSettings(
  database: D1Database,
  deploymentKey: string,
  actorSubject: string,
  settings: AppSettings,
): Promise<AppUserStoreResult<AppSettings>> {
  try {
    await database.batch([
      database
        .prepare(
          "INSERT INTO app_settings (deployment_key, setting_key, setting_value, updated_by) VALUES (?, 'application_title', ?, ?) ON CONFLICT (deployment_key, setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP",
        )
        .bind(deploymentKey, settings.applicationTitle, actorSubject),
      database
        .prepare(
          "INSERT INTO app_settings (deployment_key, setting_key, setting_value, updated_by) VALUES (?, 'theme_preset', ?, ?) ON CONFLICT (deployment_key, setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP",
        )
        .bind(deploymentKey, settings.themePreset, actorSubject),
      database
        .prepare(
          "INSERT INTO app_branding (deployment_key, logo_url, updated_by) VALUES (?, ?, ?) ON CONFLICT (deployment_key) DO UPDATE SET logo_url = excluded.logo_url, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP",
        )
        .bind(deploymentKey, settings.applicationLogoUrl, actorSubject),
    ]);
    return { ok: true, value: settings };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/**
 * Loads the admin's assistant panel switch: `true` or `false` once an admin has set it, `null`
 * before. The code setting (`ASSISTANT_ENABLED_IN_CODE`) is applied by the caller, not here.
 */
export async function getStoredAssistantSwitch(
  database: D1Database,
  deploymentKey: string,
): Promise<AppUserStoreResult<boolean | null>> {
  try {
    const row = await database
      .prepare("SELECT enabled FROM app_assistant_panel WHERE deployment_key = ?")
      .bind(deploymentKey)
      .first<unknown>();
    if (row === null) return { ok: true, value: null };
    if (!isRecord(row) || (row.enabled !== 0 && row.enabled !== 1)) {
      return { ok: false, error: "invalid-settings-row" };
    }
    return { ok: true, value: row.enabled === 1 };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/** Saves the admin's assistant panel switch for the current Preview or production. */
export async function saveAssistantSwitch(
  database: D1Database,
  deploymentKey: string,
  actorSubject: string,
  enabled: boolean,
): Promise<AppUserStoreResult<boolean>> {
  try {
    await database
      .prepare(
        "INSERT INTO app_assistant_panel (deployment_key, enabled, updated_by) VALUES (?, ?, ?) ON CONFLICT (deployment_key) DO UPDATE SET enabled = excluded.enabled, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP",
      )
      .bind(deploymentKey, enabled ? 1 : 0, actorSubject)
      .run();
    return { ok: true, value: enabled };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}
