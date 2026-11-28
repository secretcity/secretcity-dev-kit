import { bindings } from "cf/config";
import { defineAppRoles, serializeAppRolePolicy, type AppRolePolicyInput } from "./app-roles.ts";

/**
 * The `APP_ROLES` text binding for `cloudflare.config.ts`: which addresses (and, optionally, which
 * of your identity provider's groups) make a person an admin or a member of this app. Throws at
 * config time on a malformed policy (see `defineAppRoles`).
 *
 * ```ts
 * APP_ROLES: appRolesBinding({ adminEmails: ["you@example.com"], memberEmails: [] }),
 * ```
 */
export function appRolesBinding(input: AppRolePolicyInput): ReturnType<typeof bindings.text> {
  return bindings.text(serializeAppRolePolicy(defineAppRoles(input)));
}
