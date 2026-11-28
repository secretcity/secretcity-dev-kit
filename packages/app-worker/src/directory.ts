import type { AccessPersonPrincipal } from "./access.ts";

/** The person a verified Access sign-in yields, without the `kind` tag; an {@link AccessPersonPrincipal} fits. */
export type AppUserPrincipal = Omit<AccessPersonPrincipal, "kind">;
import {
  DEFAULT_APP_COLOR_MODE,
  parseAppColorMode,
  parseAppDisplayName,
  parseAppUserRole,
  type AppColorMode,
  type AppUserRole,
} from "./directory-values.ts";

/** A D1-backed app user within one production or Preview data namespace. */
export interface AppUser {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: AppUserRole;
}

/** One active app identity or pending email-based app record in the admin directory. */
export interface AppUserDirectoryEntry {
  readonly displayName: string;
  readonly email: string;
  readonly role: AppUserRole;
  readonly status: "active" | "pending";
}

/** A user's independent appearance preference, separate from app-wide theme settings. */
export interface AppUserPreferences {
  readonly colorMode: AppColorMode;
}

/** Expected persistence failures returned by the app-user and settings store. */
export type AppUserStoreError =
  | "database-unavailable"
  | "invalid-user-row"
  | "invalid-settings-row"
  | "invalid-preferences-row"
  | "user-not-provisioned"
  | "user-already-exists"
  | "user-not-found"
  | "last-administrator";

/** Result of one app-user or settings persistence operation. */
export type AppUserStoreResult<Value> =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly error: AppUserStoreError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseAppUserRow(value: unknown): AppUser | undefined {
  if (!isRecord(value)) return undefined;
  if (typeof value.access_subject !== "string" || typeof value.display_name !== "string") {
    return undefined;
  }
  if (typeof value.email !== "string" || (value.role !== "admin" && value.role !== "member")) {
    return undefined;
  }

  const displayName = parseAppDisplayName(value.display_name);
  const email = value.email.trim().toLowerCase();
  if (!displayName || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return undefined;

  return {
    id: value.access_subject,
    displayName,
    email,
    role: value.role,
  };
}

/**
 * Finds an existing app user by Access subject without creating one, so a lookup never turns into
 * a new sign-in.
 */
export async function findAppUser(
  database: D1Database,
  deploymentKey: string,
  accessSubject: string,
): Promise<AppUserStoreResult<AppUser | undefined>> {
  try {
    const row = await database
      .prepare(
        "SELECT access_subject, display_name, email, role FROM app_users WHERE deployment_key = ? AND access_subject = ?",
      )
      .bind(deploymentKey, accessSubject)
      .first<unknown>();
    if (row === null) return { ok: true, value: undefined };
    const user = parseAppUserRow(row);
    return user ? { ok: true, value: user } : { ok: false, error: "invalid-user-row" };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/**
 * Records the signed-in person in the app directory with the role `authorizeAppRole` gave them, and
 * returns the row. The row is a cache and profile: the role is rewritten whenever it differs, so a
 * change to the role lists takes effect on the person's next request.
 * There is no first-user admin and no invitation: call this only after `authorizeAppRole` admitted
 * the person. An address already held by a different Access subject is refused
 * (`user-not-provisioned`) rather than taken over.
 */
export async function syncAppUser(
  database: D1Database,
  deploymentKey: string,
  principal: AppUserPrincipal,
  role: AppUserRole,
): Promise<AppUserStoreResult<AppUser>> {
  try {
    const existing = await database
      .prepare(
        "SELECT access_subject, display_name, email, role FROM app_users WHERE deployment_key = ? AND access_subject = ?",
      )
      .bind(deploymentKey, principal.subject)
      .first<unknown>();
    if (existing !== null) {
      const user = parseAppUserRow(existing);
      if (!user) return { ok: false, error: "invalid-user-row" };
      if (user.role === role) return { ok: true, value: user };
      await database
        .prepare(
          "UPDATE app_users SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE deployment_key = ? AND access_subject = ?",
        )
        .bind(role, deploymentKey, principal.subject)
        .run();
      return { ok: true, value: { ...user, role } };
    }

    await database
      .prepare(
        "INSERT OR IGNORE INTO app_users (deployment_key, access_subject, email, display_name, role) VALUES (?, ?, ?, ?, ?)",
      )
      .bind(deploymentKey, principal.subject, principal.email, principal.displayName, role)
      .run();
    const created = await database
      .prepare(
        "SELECT access_subject, display_name, email, role FROM app_users WHERE deployment_key = ? AND access_subject = ?",
      )
      .bind(deploymentKey, principal.subject)
      .first<unknown>();
    if (created === null) return { ok: false, error: "user-not-provisioned" };
    const user = parseAppUserRow(created);
    if (!user) return { ok: false, error: "invalid-user-row" };
    // A concurrent first request may have written another role; this request's decision wins.
    if (user.role !== role) {
      await database
        .prepare(
          "UPDATE app_users SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE deployment_key = ? AND access_subject = ?",
        )
        .bind(role, deploymentKey, principal.subject)
        .run();
      return { ok: true, value: { ...user, role } };
    }
    return { ok: true, value: user };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/** Updates only the current authenticated user's D1 display name. */
export async function saveAppUserDisplayName(
  database: D1Database,
  deploymentKey: string,
  accessSubject: string,
  displayName: string,
): Promise<AppUserStoreResult<AppUser>> {
  try {
    await database
      .prepare(
        "UPDATE app_users SET display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE deployment_key = ? AND access_subject = ?",
      )
      .bind(displayName, deploymentKey, accessSubject)
      .run();
    const row = await database
      .prepare(
        "SELECT access_subject, display_name, email, role FROM app_users WHERE deployment_key = ? AND access_subject = ?",
      )
      .bind(deploymentKey, accessSubject)
      .first<unknown>();
    if (row === null) return { ok: false, error: "user-not-provisioned" };
    const user = parseAppUserRow(row);
    return user ? { ok: true, value: user } : { ok: false, error: "invalid-user-row" };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/**
 * Lists the people who have signed in to one app or Preview namespace, with the role the lists
 * gave them at their last request. Roles come from the role lists, so there are no pending entries.
 */
export async function listAppUserDirectory(
  database: D1Database,
  deploymentKey: string,
): Promise<AppUserStoreResult<readonly AppUserDirectoryEntry[]>> {
  try {
    const activeResult = await database
      .prepare(
        "SELECT u.access_subject, u.display_name, u.email, u.role FROM app_users u WHERE u.deployment_key = ? ORDER BY u.display_name COLLATE NOCASE, u.email COLLATE NOCASE",
      )
      .bind(deploymentKey)
      .all<unknown>();
    const users: AppUserDirectoryEntry[] = [];

    for (const row of activeResult.results) {
      const user = parseAppUserRow(row);
      if (!user) return { ok: false, error: "invalid-user-row" };
      users.push({
        displayName: user.displayName,
        email: user.email,
        role: user.role,
        status: "active",
      });
    }

    users.sort((left, right) => {
      return (
        left.displayName.localeCompare(right.displayName) || left.email.localeCompare(right.email)
      );
    });
    return { ok: true, value: users };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/** Removes a signed-in person's cached row while preserving at least one active administrator. */
export async function deleteAppUser(
  database: D1Database,
  deploymentKey: string,
  email: string,
): Promise<AppUserStoreResult<void>> {
  try {
    const active = await database
      .prepare("SELECT role FROM app_users WHERE deployment_key = ? AND email = ?")
      .bind(deploymentKey, email)
      .first<unknown>();
    if (active !== null) {
      if (!isRecord(active) || !parseAppUserRole(active.role)) {
        return { ok: false, error: "invalid-user-row" };
      }
      const result = await database
        .prepare(
          "DELETE FROM app_users WHERE deployment_key = ? AND email = ? AND (role != 'admin' OR (SELECT COUNT(*) FROM app_users WHERE deployment_key = ? AND role = 'admin') > 1)",
        )
        .bind(deploymentKey, email, deploymentKey)
        .run();
      if (result.meta.changes === 0) {
        return active.role === "admin"
          ? { ok: false, error: "last-administrator" }
          : { ok: false, error: "user-not-found" };
      }
      return { ok: true, value: undefined };
    }

    return { ok: false, error: "user-not-found" };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/** Reads one app user's color preference, defaulting to system mode. */
export async function getAppUserPreferences(
  database: D1Database,
  deploymentKey: string,
  accessSubject: string,
): Promise<AppUserStoreResult<AppUserPreferences>> {
  try {
    const row = await database
      .prepare(
        "SELECT color_mode FROM app_user_preferences WHERE deployment_key = ? AND access_subject = ?",
      )
      .bind(deploymentKey, accessSubject)
      .first<unknown>();
    if (row === null) {
      return { ok: true, value: { colorMode: DEFAULT_APP_COLOR_MODE } };
    }
    if (!isRecord(row) || typeof row.color_mode !== "string") {
      return { ok: false, error: "invalid-preferences-row" };
    }

    const colorMode = parseAppColorMode(row.color_mode);
    return colorMode
      ? { ok: true, value: { colorMode } }
      : { ok: false, error: "invalid-preferences-row" };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}

/** Persists the current user's color preference without changing other profiles. */
export async function saveAppUserPreferences(
  database: D1Database,
  deploymentKey: string,
  accessSubject: string,
  colorMode: AppColorMode,
): Promise<AppUserStoreResult<AppUserPreferences>> {
  try {
    await database
      .prepare(
        "INSERT INTO app_user_preferences (deployment_key, access_subject, color_mode) VALUES (?, ?, ?) ON CONFLICT (deployment_key, access_subject) DO UPDATE SET color_mode = excluded.color_mode, updated_at = CURRENT_TIMESTAMP",
      )
      .bind(deploymentKey, accessSubject, colorMode)
      .run();
    return { ok: true, value: { colorMode } };
  } catch {
    return { ok: false, error: "database-unavailable" };
  }
}
