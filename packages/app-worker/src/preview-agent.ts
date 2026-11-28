import type { AccessPersonPrincipal, AccessServicePrincipal } from "./access.ts";

/** The directory email of the Preview agent, the seeded user an agent verifier signs in as. */
export const PREVIEW_AGENT_EMAIL = "preview-agent@example.com";

/** The directory display name of the Preview agent. */
export const PREVIEW_AGENT_DISPLAY_NAME = "Preview agent";

/** The role a Preview agent holds in the app; `member` unless the Preview sets `admin` on purpose. */
export type PreviewAgentRole = "admin" | "member";

/**
 * The Worker environment fields the Preview agent mapping reads. Set `PREVIEW_AGENT_CLIENT_ID` and
 * `PREVIEW_AGENT_ROLE` only in the Preview mode of `cloudflare.config.ts`.
 */
export interface PreviewAgentEnvironment {
  readonly APP_ENV?: string;
  /** Client id of the Access service token (its JWT `common_name`) allowed to act as the agent. */
  readonly PREVIEW_AGENT_CLIENT_ID?: string;
  /** `admin` or `member` (default). Anything else is `member`. */
  readonly PREVIEW_AGENT_ROLE?: string;
}

/** The Preview agent mapping an environment allows. */
export interface PreviewAgentConfiguration {
  readonly clientId: string;
  readonly role: PreviewAgentRole;
}

/**
 * Reads the Preview agent mapping. Returns `undefined` unless `APP_ENV` is exactly `preview` and a
 * client id is set, so production never maps a service token to a user, whatever else is configured.
 */
export function readPreviewAgentConfiguration(
  env: PreviewAgentEnvironment,
): PreviewAgentConfiguration | undefined {
  if (env.APP_ENV !== "preview") return undefined;
  const clientId =
    typeof env.PREVIEW_AGENT_CLIENT_ID === "string" ? env.PREVIEW_AGENT_CLIENT_ID.trim() : "";
  if (clientId.length === 0) return undefined;
  return { clientId, role: env.PREVIEW_AGENT_ROLE?.trim() === "admin" ? "admin" : "member" };
}

/**
 * Maps a verified Access service token to the Preview agent person when its `common_name` is the
 * configured client id. Returns `undefined` for any other token or outside a Preview.
 */
export function mapServiceTokenToPreviewAgent(
  principal: AccessServicePrincipal,
  env: PreviewAgentEnvironment,
): AccessPersonPrincipal | undefined {
  const configuration = readPreviewAgentConfiguration(env);
  if (!configuration || principal.commonName !== configuration.clientId) return undefined;
  return {
    kind: "person",
    subject: `preview-agent:${configuration.clientId}`,
    email: PREVIEW_AGENT_EMAIL,
    displayName: PREVIEW_AGENT_DISPLAY_NAME,
    local: false,
    previewAgent: { role: configuration.role },
  };
}
