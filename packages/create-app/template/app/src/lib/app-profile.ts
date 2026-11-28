import { parseAppColorMode, type AppColorMode } from "./app-settings.ts";

/** App-level authorization roles stored separately from Cloudflare Access policy. */
export const APP_USER_ROLES = ["admin", "member"] as const;

/** One role assigned to a verified app user in D1. */
export type AppUserRole = (typeof APP_USER_ROLES)[number];

/** Profile information and personal display preference for the current app user. */
export interface AppProfile {
  readonly displayName: string;
  readonly email: string;
  readonly role: AppUserRole;
  readonly colorMode: AppColorMode;
}

/** Failure reasons returned when parsing the current-user profile response. */
export type ParseAppProfileError =
  | "not-an-object"
  | "invalid-identity"
  | "invalid-display-name"
  | "invalid-role"
  | "invalid-color-mode";

/** Result of parsing the current-user profile received from the Worker API. */
export type ParseAppProfileResult =
  | { readonly ok: true; readonly value: AppProfile }
  | { readonly ok: false; readonly reason: ParseAppProfileError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Parses a user role received from an admin form or the app API. */
export function parseAppUserRole(value: unknown): AppUserRole | undefined {
  return APP_USER_ROLES.find((role) => role === value);
}

/** Parses and normalizes an email address received by the app user directory. */
export function parseAppUserEmail(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const email = value.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
}

/** Parses a user-selected display name before storing it in the app directory. */
export function parseAppDisplayName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const displayName = value.trim();
  return displayName.length > 0 && displayName.length <= 80 ? displayName : undefined;
}

/** Parses the D1-backed current-user profile before exposing it to the UI. */
export function parseAppProfile(value: unknown): ParseAppProfileResult {
  if (!isRecord(value)) return { ok: false, reason: "not-an-object" };
  const displayName = parseAppDisplayName(value.displayName);
  if (!displayName) return { ok: false, reason: "invalid-display-name" };
  const email = parseAppUserEmail(value.email);
  if (!email) return { ok: false, reason: "invalid-identity" };
  const role = parseAppUserRole(value.role);
  if (!role) return { ok: false, reason: "invalid-role" };

  const colorMode = parseAppColorMode(value.colorMode);
  if (!colorMode) return { ok: false, reason: "invalid-color-mode" };

  return {
    ok: true,
    value: {
      displayName,
      email,
      role,
      colorMode,
    },
  };
}
