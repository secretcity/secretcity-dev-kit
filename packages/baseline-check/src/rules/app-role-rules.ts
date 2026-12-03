import type { StaticRule } from "../baseline-check-types.ts";
import { lineOfMatch, lineOfOffset } from "../jsonc-text.ts";
import { blankComments, claimsBaselineAtLeast, finding } from "./rule-helpers.ts";

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isGroupList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (group) => typeof group === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/.test(group),
    )
  );
}

function isEmailList(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.every(
      (email) =>
        typeof email === "string" &&
        // Trim ASCII spaces and tabs only, as the Worker does (String#trim would also strip
        // Unicode spaces and newlines, passing an address the Worker then rejects).
        /^[\x21-\x3f\x41-\x7e]+@[\x21-\x3f\x41-\x7e]+\.[\x21-\x3f\x41-\x7e]+$/.test(
          email.replace(/^[ \t]+|[ \t]+$/g, ""),
        ),
    )
  );
}

/**
 * Whether a usable `APP_ROLES` policy names no admin at all (no address, no group): valid on a
 * fresh copy, but nobody can administer the app until an address is added.
 */
export function appRolesHasNoAdmin(value: unknown): boolean {
  if (typeof value !== "string") return false;
  try {
    const policy = recordOf(JSON.parse(value));
    const count = (list: unknown) => (Array.isArray(list) ? list.length : 0);
    return policy !== undefined && count(policy.adminEmails) + count(policy.adminGroups) === 0;
  } catch {
    return false;
  }
}

const ROLE_LISTS = ["adminEmails", "memberEmails", "adminGroups", "memberGroups"] as const;

/**
 * The role lists of `service.yaml` `access` that differ from the `APP_ROLES` policy, or an empty
 * list when they agree (or when there is no `access` block to compare with). Addresses compare
 * lower-cased; order and duplicates do not matter.
 */
export function appRolesMismatch(
  value: unknown,
  access: Record<string, unknown> | undefined,
): string[] {
  if (access === undefined || typeof value !== "string") return [];
  let policy: Record<string, unknown> | undefined;
  try {
    policy = recordOf(JSON.parse(value));
  } catch {
    return [];
  }
  const normal = (list: unknown, lower: boolean) =>
    [
      ...new Set(
        (Array.isArray(list) ? list : []).map((entry) => {
          const text = String(entry).trim();
          return lower ? text.toLowerCase() : text;
        }),
      ),
    ].sort();
  return ROLE_LISTS.filter((key) => {
    const lower = key.endsWith("Emails");
    return (
      JSON.stringify(normal(policy?.[key], lower)) !== JSON.stringify(normal(access[key], lower))
    );
  });
}

/**
 * Why an `APP_ROLES` value is not a usable role policy, or `undefined` when it is. Mirrors
 * `parseAppRolePolicy` in `@secretcity/app-worker/app-roles`, which the Worker uses at runtime.
 */
export function appRolesProblem(value: unknown): string | undefined {
  if (typeof value !== "string" || value.trim().length === 0) return "is missing or empty";
  let policy: Record<string, unknown> | undefined;
  try {
    policy = recordOf(JSON.parse(value));
  } catch {
    return "is not JSON";
  }
  if (!policy) return "is not an object";
  const adminEmails = policy.adminEmails ?? [];
  const memberEmails = policy.memberEmails ?? [];
  if (!isEmailList(adminEmails)) return "has a malformed adminEmails list";
  if (!isEmailList(memberEmails)) return "has a malformed memberEmails list";
  const lower = (list: readonly string[]) => list.map((email) => email.trim().toLowerCase());
  if (lower(adminEmails).some((email) => lower(memberEmails).includes(email))) {
    return "lists an address as both admin and member";
  }
  const adminGroups = policy.adminGroups ?? [];
  const memberGroups = policy.memberGroups ?? [];
  if (!isGroupList(adminGroups)) return "has a malformed adminGroups list";
  if (!isGroupList(memberGroups)) return "has a malformed memberGroups list";
  if (adminGroups.some((group) => memberGroups.includes(group))) {
    return "lists a group as both admin and member";
  }
  return undefined;
}

/**
 * BL-205: a web app decides roles from the verified address (and optionally identity-provider
 * groups) through `@secretcity/app-worker`. `APP_ROLES` (from `appRolesBinding`) is a
 * valid policy in production and in the Preview; the Worker calls `authorizeAppRole` from
 * `@secretcity/app-worker`; and no Worker code invites people or bootstraps a first-user admin.
 * An error for apps that claim baseline 0.6.0 or newer, a warning for older claims.
 */
const rolesFromAppRolePolicy: StaticRule = {
  id: "BL-205",
  title:
    "Web apps take roles from APP_ROLES (addresses, optionally groups): declared with appRolesBinding, authorizeAppRole on every request, no invitations or first-user admin",
  check(project) {
    if (project.kind !== "web") return [];
    // A stack that could not be evaluated is BL-701's finding; this one would only follow from it.
    if (project.workerConfig.loadError !== undefined) return [];
    const severity = claimsBaselineAtLeast(project, 6) ? "error" : "warn";
    const found = [];
    const config = project.workerConfig;
    const text = config.text ?? "";
    const scopes: [string, Record<string, unknown> | undefined][] = [
      ["vars", recordOf(config.data?.vars)],
      ["previews.vars", recordOf(recordOf(config.data?.previews)?.vars)],
    ];
    for (const [scope, vars] of scopes) {
      if (scope === "previews.vars" && vars === undefined) continue;
      const problem = appRolesProblem(vars?.APP_ROLES);
      if (problem) {
        found.push(
          finding(
            "BL-205",
            severity,
            config.path,
            `${scope}.APP_ROLES ${problem}.`,
            'Declare it with `APP_ROLES: appRolesBinding(signIn.roles)` from "@secretcity/app-worker/app-roles-binding", with the lists in service.yaml `access`.',
            lineOfMatch(text, /APP_ROLES/),
          ),
        );
      } else if (
        appRolesMismatch(vars?.APP_ROLES, recordOf(recordOf(project.serviceYaml.data)?.access))
          .length > 0
      ) {
        const lists = appRolesMismatch(
          vars?.APP_ROLES,
          recordOf(recordOf(project.serviceYaml.data)?.access),
        );
        found.push(
          finding(
            "BL-205",
            severity,
            config.path,
            `${scope}.APP_ROLES differs from service.yaml access in ${lists.join(", ")}, so Access and the app would admit different people.`,
            "Bind it from service.yaml: `APP_ROLES: appRolesBinding(signIn.roles)` with readSignInSettings.",
            lineOfMatch(text, /APP_ROLES/),
          ),
        );
      } else if (scope === "vars" && appRolesHasNoAdmin(vars?.APP_ROLES)) {
        found.push(
          finding(
            "BL-205",
            "warn",
            config.path,
            "APP_ROLES names no admin address or group: nobody can administer the app yet.",
            "Add your address to service.yaml access.adminEmails and merge it into main through a pull request; then a person runs vp run infra:plan and vp run infra:apply <code>.",
            lineOfMatch(text, /APP_ROLES/),
          ),
        );
      }
    }

    const callers = project.workerFiles.filter((file) =>
      /\bauthorizeAppRole\s*\(/.test(blankComments(file.text)),
    );
    if (callers.length === 0) {
      found.push(
        finding(
          "BL-205",
          severity,
          config.path,
          "No Worker code calls authorizeAppRole, so the app does not check roles.",
          'After authenticateAccessRequest, call `authorizeAppRole(request, principal, composeAppRoleDependencies(env))` from "@secretcity/app-worker/app-roles" and refuse with `appRoleRefusalResponse`; then `syncAppUser` with the role.',
        ),
      );
    }
    for (const caller of callers) {
      if (!/from\s+["']@secretcity\/app-worker(?:\/app-roles)?["']/.test(caller.text)) {
        found.push(
          finding(
            "BL-205",
            severity,
            caller.path,
            "authorizeAppRole is not the one from @secretcity/app-worker.",
            'Import it from "@secretcity/app-worker/app-roles".',
          ),
        );
      }
    }

    for (const file of project.workerFiles) {
      if (/\.test\.tsx?$/.test(file.path)) continue;
      const code = blankComments(file.text);
      for (const match of code.matchAll(/INSERT\s+(?:OR\s+\w+\s+)?INTO\s+app_user_invites\b/gi)) {
        found.push(
          finding(
            "BL-205",
            severity,
            file.path,
            "Writes an app_user_invites row: invitations no longer grant access or a role.",
            "Delete the invitation path; people get access by being listed in service.yaml access.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
      for (const match of code.matchAll(
        /'admin'\s+WHERE\s+NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+app_users/gi,
      )) {
        found.push(
          finding(
            "BL-205",
            severity,
            file.path,
            "Bootstraps the first person to sign in as an admin.",
            "Delete the bootstrap; admins are listed in service.yaml access.adminEmails (or adminGroups).",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }
    return found;
  },
};

/** The role rule, BL-205. */
export const appRoleRules: readonly StaticRule[] = [rolesFromAppRolePolicy];
