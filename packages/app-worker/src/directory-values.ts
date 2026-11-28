/** App-level authorization roles stored separately from Cloudflare Access policy. */
export const APP_USER_ROLES = ["admin", "member"] as const;

/** One role assigned to a verified app user in D1. */
export type AppUserRole = (typeof APP_USER_ROLES)[number];

/** Role a person gets when none is named. */
export const DEFAULT_APP_USER_ROLE: AppUserRole = "member";

/** Per-user color modes supported by the profile menu. */
export const APP_COLOR_MODES = ["system", "light", "dark"] as const;

/** One supported per-user color mode. */
export type AppColorMode = (typeof APP_COLOR_MODES)[number];

/** Default color preference used by new app-user profiles. */
export const DEFAULT_APP_COLOR_MODE: AppColorMode = "system";

/** Parses a user role received from an admin form or the app API. */
export function parseAppUserRole(value: unknown): AppUserRole | undefined {
  return APP_USER_ROLES.find((role) => role === value);
}

/** Parses a per-user color mode value received from D1, HTTP, or a form control. */
export function parseAppColorMode(value: unknown): AppColorMode | undefined {
  return APP_COLOR_MODES.find((colorMode) => colorMode === value);
}

/** Parses and normalizes an email address received by the app user directory. */
export function parseAppUserEmail(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
}

/** Parses a user-selected display name (1 to 80 characters) before storing it in the directory. */
export function parseAppDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const displayName = value.trim();
  return displayName.length > 0 && displayName.length <= 80 ? displayName : undefined;
}
