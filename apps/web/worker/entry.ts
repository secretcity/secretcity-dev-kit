import {
  authenticateAccessRequest,
  type AccessAuthenticationError,
} from "@secretcity/app-worker/access";
import {
  appRoleRefusalResponse,
  authorizeAppRole,
  composeAppRoleDependencies,
  readAppRolePolicy,
} from "@secretcity/app-worker/app-roles";
import {
  getAppUserPreferences,
  listAppUserDirectory,
  syncAppUser,
  saveAppUserDisplayName,
  saveAppUserPreferences,
  type AppUser,
  type AppUserStoreError,
  type AppUserStoreResult,
} from "@secretcity/app-worker/directory";
import {
  getAppSettings,
  getStoredAssistantSwitch,
  saveAppSettings,
  saveAssistantSwitch,
} from "./app-settings-store.ts";
import type { AppWorkerEnvironment } from "./types.ts";
import { APP_NAME } from "../src/brand.ts";
import { ASSISTANT_ENABLED_IN_CODE } from "../src/assistant-setting.ts";
import {
  parseAppColorMode,
  parseAppSettings,
  parseAssistantSwitchRequest,
  resolveAssistantSetting,
} from "../src/lib/app-settings.ts";
import { parseAppDisplayName } from "../src/lib/app-profile.ts";
import { appRoutes } from "./app/routes.ts";
import { appTools } from "./app/tools.ts";

const MAX_SETTINGS_REQUEST_BYTES = 4_096;

const appWorker = {
  fetch(request: Request, env: AppWorkerEnvironment): Promise<Response> {
    return handleApplicationRequest(request, env);
  },
} satisfies ExportedHandler<Env>;

async function handleApplicationRequest(
  request: Request,
  env: AppWorkerEnvironment,
): Promise<Response> {
  const url = new URL(request.url);
  const authentication = await authenticateAccessRequest(request, env, {
    allowLocalIdentity: import.meta.env.DEV,
    // Honoured only when APP_ENV is "preview": lets the Preview verifier sign in as the seeded agent.
    previewAgent: true,
  });
  if (!authentication.ok) return accessFailureResponse(authentication.error);

  if (url.pathname === "/api/health" && request.method === "GET") {
    return Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } });
  }

  // The client router matches any letter case and a browser may send a percent-encoded letter, so the
  // administration gate and the kit-page guard read the path the way the router does.
  const path = normaliseRequestPath(url.pathname);
  const isApiRequest = (path ?? url.pathname.toLowerCase()).startsWith("/api/");
  const isAdminPage = path === "/admin" || path?.startsWith("/admin/") === true;
  const isHtmlPage = request.headers.get("accept")?.includes("text/html") ?? false;
  const needsAppUser = isApiRequest || isAdminPage || isHtmlPage || path === undefined;
  if (needsAppUser) {
    if (path === undefined) {
      return Response.json({ error: "bad-request" }, { status: 400 });
    }
    if (!env.DB) {
      return Response.json({ error: "database-not-configured" }, { status: 503 });
    }
    const deploymentKey = getDeploymentKey(env.APP_ENV, url);
    if (!deploymentKey) {
      return Response.json({ error: "app-environment-not-configured" }, { status: 503 });
    }
    // The role comes from the access lists on every request (APP_ROLES in cloudflare.config.ts,
    // from service.yaml). Not listed, no access: there is no first-user admin and no invitation.
    const role = await authorizeAppRole(
      request,
      authentication.principal,
      composeAppRoleDependencies(env),
    );
    if (!role.ok) return appRoleRefusalResponse(request, role.error, APP_NAME);
    const appUser: AppUserStoreResult<AppUser> = await syncAppUser(
      env.DB,
      deploymentKey,
      authentication.principal,
      role.role,
    );
    if (!appUser.ok) return appUserStoreFailureResponse(appUser.error);

    // Administration is for admins: the pages, and every /api/admin/ path, before any route (the kit's
    // or the app's) can answer it.
    const isAdminApi = path === "/api/admin" || path.startsWith("/api/admin/");
    if ((isAdminPage || isAdminApi) && appUser.value.role !== "admin") {
      return Response.json({ error: "forbidden" }, { status: 403 });
    }

    if (url.pathname === "/api/app/me" && request.method === "GET") {
      const preferences = await getAppUserPreferences(env.DB, deploymentKey, appUser.value.id);
      if (!preferences.ok) return appUserStoreFailureResponse(preferences.error);
      return Response.json(
        {
          displayName: appUser.value.displayName,
          email: appUser.value.email,
          role: appUser.value.role,
          colorMode: preferences.value.colorMode,
        },
        { headers: { "cache-control": "no-store" } },
      );
    }

    if (url.pathname === "/api/app/profile") {
      if (request.method !== "PUT") return methodNotAllowed("PUT");
      const body = await readJsonRequestBody(request, MAX_SETTINGS_REQUEST_BYTES);
      if (!body.ok) {
        const status = body.error === "request-too-large" ? 413 : 400;
        return Response.json({ error: body.error }, { status });
      }
      const displayName = parseRequestedDisplayName(body.value);
      if (!displayName) return Response.json({ error: "invalid-display-name" }, { status: 400 });

      const savedUser = await saveAppUserDisplayName(
        env.DB,
        deploymentKey,
        appUser.value.id,
        displayName,
      );
      if (!savedUser.ok) return appUserStoreFailureResponse(savedUser.error);
      const preferences = await getAppUserPreferences(env.DB, deploymentKey, appUser.value.id);
      return preferences.ok
        ? Response.json(
            {
              displayName: savedUser.value.displayName,
              email: savedUser.value.email,
              role: savedUser.value.role,
              colorMode: preferences.value.colorMode,
            },
            { headers: { "cache-control": "no-store" } },
          )
        : appUserStoreFailureResponse(preferences.error);
    }

    if (url.pathname === "/api/app/settings" && request.method === "GET") {
      const settings = await getAppSettings(env.DB, deploymentKey);
      return settings.ok
        ? Response.json(settings.value, { headers: { "cache-control": "no-store" } })
        : appUserStoreFailureResponse(settings.error);
    }

    // The assistant panel: on or off for everyone, and whether code or an admin decided it.
    if (url.pathname === "/api/app/assistant" && request.method === "GET") {
      const stored = await getStoredAssistantSwitch(env.DB, deploymentKey);
      return stored.ok
        ? Response.json(resolveAssistantSetting(ASSISTANT_ENABLED_IN_CODE, stored.value), {
            headers: { "cache-control": "no-store" },
          })
        : appUserStoreFailureResponse(stored.error);
    }

    if (url.pathname === "/api/admin/assistant") {
      if (request.method !== "PUT") return methodNotAllowed("PUT");
      if (appUser.value.role !== "admin") {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      // Code wins: while service.yaml sets frame.assistant.enabled, the switch is locked.
      if (ASSISTANT_ENABLED_IN_CODE !== null) {
        return Response.json({ error: "assistant-set-in-code" }, { status: 409 });
      }
      const body = await readJsonRequestBody(request, MAX_SETTINGS_REQUEST_BYTES);
      if (!body.ok) {
        const status = body.error === "request-too-large" ? 413 : 400;
        return Response.json({ error: body.error }, { status });
      }
      const enabled = parseAssistantSwitchRequest(body.value);
      if (enabled === undefined) {
        return Response.json({ error: "invalid-assistant-switch" }, { status: 400 });
      }
      const saved = await saveAssistantSwitch(
        env.DB,
        deploymentKey,
        authentication.principal.subject,
        enabled,
      );
      return saved.ok
        ? Response.json(resolveAssistantSetting(ASSISTANT_ENABLED_IN_CODE, saved.value), {
            headers: { "cache-control": "no-store" },
          })
        : appUserStoreFailureResponse(saved.error);
    }

    if (url.pathname === "/api/app/preferences") {
      if (request.method !== "PUT") return methodNotAllowed("PUT");
      const body = await readJsonRequestBody(request, MAX_SETTINGS_REQUEST_BYTES);
      if (!body.ok) {
        const status = body.error === "request-too-large" ? 413 : 400;
        return Response.json({ error: body.error }, { status });
      }
      const colorMode = parseRequestedColorMode(body.value);
      if (!colorMode) return Response.json({ error: "invalid-color-mode" }, { status: 400 });

      const saved = await saveAppUserPreferences(
        env.DB,
        deploymentKey,
        appUser.value.id,
        colorMode,
      );
      return saved.ok
        ? Response.json(saved.value, { headers: { "cache-control": "no-store" } })
        : appUserStoreFailureResponse(saved.error);
    }

    if (url.pathname === "/api/admin/users") {
      if (appUser.value.role !== "admin") {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }
      if (request.method === "GET") {
        const users = await listAppUserDirectory(env.DB, deploymentKey);
        const policy = readAppRolePolicy(env);
        // Admins see who gets each role: the service.yaml access lists, which the repository holds.
        const roles = policy
          ? {
              adminEmails: policy.adminEmails,
              memberEmails: policy.memberEmails,
              adminGroups: policy.adminGroups,
              memberGroups: policy.memberGroups,
            }
          : null;
        return users.ok
          ? Response.json(
              { users: users.value, roles },
              { headers: { "cache-control": "no-store" } },
            )
          : appUserStoreFailureResponse(users.error);
      }
      // Roles come from the service.yaml access lists; the directory is read-only here.
      return methodNotAllowed("GET");
    }

    if (url.pathname === "/api/admin/theme") {
      if (request.method !== "PUT") return methodNotAllowed("PUT");
      if (appUser.value.role !== "admin") {
        return Response.json({ error: "forbidden" }, { status: 403 });
      }

      const body = await readJsonRequestBody(request, MAX_SETTINGS_REQUEST_BYTES);
      if (!body.ok) {
        const status = body.error === "request-too-large" ? 413 : 400;
        return Response.json({ error: body.error }, { status });
      }
      const parsedSettings = parseAppSettings(body.value);
      if (!parsedSettings.ok) {
        return Response.json({ error: parsedSettings.reason }, { status: 400 });
      }

      const saved = await saveAppSettings(
        env.DB,
        deploymentKey,
        authentication.principal.subject,
        parsedSettings.value,
      );
      return saved.ok
        ? Response.json(saved.value, { headers: { "cache-control": "no-store" } })
        : appUserStoreFailureResponse(saved.error);
    }

    // The app's own routes (worker/app/routes.ts, the app's file), after sign-in and the role check.
    // They never answer the kit's own pages (/profile and /admin), which are the kit's.
    const isKitPage = isAdminPage || path === "/profile" || path.startsWith("/profile/");
    for (const route of isKitPage ? [] : appRoutes) {
      const answer = await route({
        request,
        url,
        env,
        deploymentKey,
        user: appUser.value,
        tools: appTools,
      });
      if (answer) return answer;
    }

    if (isApiRequest) return Response.json({ error: "not-found" }, { status: 404 });
  }

  return env.ASSETS.fetch(request);
}

/**
 * The request path as the client router reads it: percent-decoded once and lower-cased. `undefined`
 * (refused) when it still holds a `%` after decoding, or has `//`, or a `.` or `..` segment.
 */
function normaliseRequestPath(pathname: string): string | undefined {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return undefined;
  }
  if (decoded.includes("%") || decoded.includes("//") || /(^|\/)\.{1,2}(\/|$)/.test(decoded)) {
    return undefined;
  }
  return decoded.toLowerCase();
}

function getDeploymentKey(appEnvironment: string, requestUrl: URL): string | undefined {
  if (import.meta.env.DEV || appEnvironment === "local") return "local";
  if (appEnvironment === "production") return "production";
  if (appEnvironment === "preview") return requestUrl.hostname.toLowerCase();
  return undefined;
}

function accessFailureResponse(error: AccessAuthenticationError): Response {
  const status =
    error === "access-configuration-missing" ? 503 : error === "access-token-missing" ? 401 : 403;
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

function appUserStoreFailureResponse(error: AppUserStoreError): Response {
  const status =
    error === "user-not-provisioned"
      ? 403
      : error === "database-unavailable"
        ? 503
        : error === "user-not-found"
          ? 404
          : error === "user-already-exists" || error === "last-administrator"
            ? 409
            : 500;
  return Response.json({ error }, { status, headers: { "cache-control": "no-store" } });
}

function parseRequestedDisplayName(value: unknown): string | undefined {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("displayName" in value)
  ) {
    return undefined;
  }
  return parseAppDisplayName(value.displayName);
}

function parseRequestedColorMode(value: unknown) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("colorMode" in value)
  ) {
    return undefined;
  }
  return parseAppColorMode(value.colorMode);
}

function methodNotAllowed(allowedMethod: string): Response {
  return Response.json(
    { error: "method-not-allowed" },
    { status: 405, headers: { allow: allowedMethod, "cache-control": "no-store" } },
  );
}

type JsonBodyResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: "invalid-json" | "request-too-large" };

async function readJsonRequestBody(
  request: Request,
  maximumBytes: number,
): Promise<JsonBodyResult> {
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maximumBytes) {
    return { ok: false, error: "request-too-large" };
  }

  const reader = request.body?.getReader();
  if (!reader) return { ok: false, error: "invalid-json" };

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      totalBytes += next.value.byteLength;
      if (totalBytes > maximumBytes) {
        void reader.cancel().catch(() => undefined);
        return { ok: false, error: "request-too-large" };
      }
      chunks.push(next.value);
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return { ok: true, value };
  } catch {
    return { ok: false, error: "invalid-json" };
  }
}

export default appWorker;
