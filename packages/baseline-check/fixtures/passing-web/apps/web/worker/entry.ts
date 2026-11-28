import { authenticateAccessRequest } from "@secretcity/app-worker/access";
import {
  appRoleRefusalResponse,
  authorizeAppRole,
  composeAppRoleDependencies,
} from "@secretcity/app-worker/app-roles";

export default {
  async fetch(
    request: Request,
    env: {
      ACCESS_AUD: string;
      ACCESS_TEAM_DOMAIN: string;
      APP_ROLES: string;
      DB: D1Database;
    },
  ) {
    const authentication = await authenticateAccessRequest(request, env, {
      allowLocalIdentity: import.meta.env.DEV,
    });
    if (!authentication.ok) return new Response("denied", { status: 401 });
    const role = await authorizeAppRole(
      request,
      authentication.principal,
      composeAppRoleDependencies(env),
    );
    return role.ok ? new Response("ok") : appRoleRefusalResponse(request, role.error, "Demo");
  },
};
