import { defineAppRoles, serializeAppRolePolicy, type AppRolePolicyInput } from "./app-roles.ts";

/**
 * The `APP_ROLES` text value for the Worker's `env` in `alchemy.run.ts`: which addresses (and,
 * optionally, which of your identity provider's groups) make a person an admin or a member of this
 * app. Throws when the stack loads on a malformed policy (see `defineAppRoles`).
 *
 * ```ts
 * APP_ROLES: appRolesBinding({ adminEmails: ["you@example.com"], memberEmails: [] }),
 * ```
 */
export function appRolesBinding(input: AppRolePolicyInput): string {
  return serializeAppRolePolicy(defineAppRoles(input));
}
