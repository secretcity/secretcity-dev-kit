import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import {
  mapServiceTokenToPreviewAgent,
  type PreviewAgentEnvironment,
  type PreviewAgentRole,
} from "./preview-agent.ts";

/** The Worker environment fields Access sign-in reads. Empty or missing values fail closed. */
export interface AccessEnvironment extends PreviewAgentEnvironment {
  readonly ACCESS_AUD?: string;
  readonly ACCESS_TEAM_DOMAIN?: string;
  readonly LOCAL_USER_EMAIL?: string;
}

/** Options for {@link authenticateAccessRequest}. */
export interface AuthenticateAccessOptions {
  /**
   * Accepts Access service tokens (machine clients) as well as people. A service token's JWT has a
   * `common_name` (the token's client id) and no email claim. Default `false`: web apps reject
   * service tokens and only ever see a person. Headless `kind: service` Workers opt in.
   */
  readonly allowServiceTokens?: boolean;
  /**
   * Skips Access and signs in the local development identity. Pass `import.meta.env.DEV` from the
   * Worker entry; the default is `false`, so a build that forgets it fails closed.
   */
  readonly allowLocalIdentity?: boolean;
  /**
   * Maps the Access service token named by `PREVIEW_AGENT_CLIENT_ID` to the seeded Preview agent
   * person (`preview-agent@example.com`). Honoured only when `APP_ENV` is `preview`; in
   * production the option does nothing and a service token is still rejected. Default `false`.
   */
  readonly previewAgent?: boolean;
}

/** A person proven by Cloudflare Access, or the local-only dev identity. */
export interface AccessPersonPrincipal {
  readonly kind: "person";
  readonly subject: string;
  readonly email: string;
  readonly displayName: string;
  readonly local: boolean;
  /** Set only for the Preview agent: the role its directory user is seeded with. */
  readonly previewAgent?: { readonly role: PreviewAgentRole };
  /**
   * The identity provider's groups from the token's `custom.groups` claim. Absent when the token
   * carries none: Access trims custom claims above about 1 KB, and many login methods (One-time PIN
   * among them) send none. Then
   * `authorizeAppRole` asks Access `get-identity`.
   */
  readonly groups?: readonly string[];
  /** The token's `identity_nonce`: one Access session; keys the `get-identity` cache. */
  readonly identityNonce?: string;
}

/** An Access service token (a machine client), accepted only when the caller opts in. */
export interface AccessServicePrincipal {
  readonly kind: "service";
  /** The JWT `sub` when Access sets one; otherwise the token's `commonName`. */
  readonly subject: string;
  /** The service token's client id (the JWT `common_name` claim). */
  readonly commonName: string;
}

/** Identity proven by Cloudflare Access: a person or, when opted in, a service token. */
export type AccessPrincipal = AccessPersonPrincipal | AccessServicePrincipal;

/** Safe Access authentication failures returned to the Worker boundary. */
export type AccessAuthenticationError =
  | "access-configuration-missing"
  | "access-token-missing"
  | "access-token-invalid"
  | "access-identity-invalid";

/**
 * Result of verifying a Cloudflare Access identity for one request. `Principal` is
 * {@link AccessPersonPrincipal} unless the caller opted in to service tokens.
 */
export type AccessAuthenticationResult<Principal extends AccessPrincipal = AccessPersonPrincipal> =
  | { readonly ok: true; readonly principal: Principal }
  | { readonly ok: false; readonly error: AccessAuthenticationError };

export type AccessUrls = { readonly issuer: string; readonly certsUrl: URL };
type RemoteJwkSet = ReturnType<typeof createRemoteJWKSet>;

// JWK sets are public, account-configured verification keys; caching them avoids refetching per request.
const remoteJwkSets = new Map<string, RemoteJwkSet>();

/** Derives the Access issuer and certs URL from a team domain, with or without `https://`. */
export function getAccessUrls(teamDomain: string): AccessUrls | undefined {
  try {
    const normalizedDomain = teamDomain.includes("://") ? teamDomain : `https://${teamDomain}`;
    const teamUrl = new URL(normalizedDomain);
    if (teamUrl.protocol !== "https:") return undefined;

    const certsPath = "/cdn-cgi/access/certs";
    return {
      issuer: teamUrl.origin,
      certsUrl: teamUrl.pathname.endsWith(certsPath) ? teamUrl : new URL(certsPath, teamUrl.origin),
    };
  } catch {
    return undefined;
  }
}

/** Parses an IdP `groups` claim: a list of names (or `{ name }` objects), or a single name. */
export function parseGroupsClaim(value: unknown): readonly string[] | undefined {
  const entries = typeof value === "string" ? [value] : Array.isArray(value) ? value : undefined;
  if (!entries) return undefined;
  const groups: string[] = [];
  for (const entry of entries) {
    const name =
      typeof entry === "string"
        ? entry
        : entry !== null &&
            typeof entry === "object" &&
            "name" in entry &&
            typeof entry.name === "string"
          ? entry.name
          : undefined;
    if (name === undefined) return undefined;
    const trimmed = name.trim();
    if (trimmed.length > 0 && !groups.includes(trimmed)) groups.push(trimmed);
  }
  return groups;
}

/** Parses person claims (subject and email) from a payload only after its Access signature is verified. */
export function parseAccessPrincipal(payload: unknown): AccessPersonPrincipal | undefined {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  if (!("sub" in payload) || typeof payload.sub !== "string" || payload.sub.length === 0) {
    return undefined;
  }
  if (!("email" in payload) || typeof payload.email !== "string") return undefined;

  // ASCII only, tested before lower-casing: lower-casing some non-ASCII letters folds them into
  // ASCII look-alikes (U+212A KELVIN SIGN becomes "k"), which could then match a listed address.
  // Only ASCII spaces and tabs are trimmed: String#trim also strips Unicode spaces, which would
  // let a padded look-alike through the ASCII check.
  const raw = payload.email.replace(/^[ \t]+|[ \t]+$/g, "");
  if (!/^[\x21-\x3f\x41-\x7e]+@[\x21-\x3f\x41-\x7e]+\.[\x21-\x3f\x41-\x7e]+$/.test(raw)) {
    return undefined;
  }
  const email = raw.toLowerCase();

  const candidateName =
    "name" in payload && typeof payload.name === "string" && payload.name.trim().length > 0
      ? payload.name.trim()
      : email.slice(0, email.indexOf("@"));
  const displayName =
    candidateName.length <= 80 ? candidateName : email.slice(0, email.indexOf("@"));

  const custom =
    "custom" in payload && payload.custom !== null && typeof payload.custom === "object"
      ? payload.custom
      : undefined;
  const groups =
    custom && "groups" in custom && custom.groups !== undefined && custom.groups !== null
      ? parseGroupsClaim(custom.groups)
      : undefined;
  // A groups claim that is present but malformed is not trusted; the role check then asks Access.
  const identityNonce =
    "identity_nonce" in payload &&
    typeof payload.identity_nonce === "string" &&
    payload.identity_nonce.length > 0
      ? payload.identity_nonce
      : undefined;

  return {
    kind: "person",
    subject: payload.sub,
    email,
    displayName,
    local: false,
    ...(groups ? { groups } : {}),
    ...(identityNonce ? { identityNonce } : {}),
  };
}

/**
 * Parses service token claims from a payload only after its Access signature is verified. A
 * service token carries `common_name` and no `email`; a payload with an email claim is never a
 * service token, so a malformed person token cannot fall through to this path.
 */
export function parseAccessServicePrincipal(payload: unknown): AccessServicePrincipal | undefined {
  if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  if ("email" in payload) return undefined;
  if (!("common_name" in payload) || typeof payload.common_name !== "string") return undefined;
  const commonName = payload.common_name.trim();
  if (commonName.length === 0) return undefined;

  const subject =
    "sub" in payload && typeof payload.sub === "string" && payload.sub.length > 0
      ? payload.sub
      : commonName;
  return { kind: "service", subject, commonName };
}

/** Verification options for {@link verifyAccessJwt}. */
export interface VerifyAccessJwtOptions {
  /** Accepts a service token when the payload has no person identity. Default `false`. */
  readonly allowServiceTokens?: boolean;
}

/**
 * Verifies an Access JWT signature and its required issuer, audience, and RS256 algorithm. The
 * checks are identical for people and service tokens; only the claims read afterwards differ.
 */
export async function verifyAccessJwt(
  token: string,
  keyResolver: JWTVerifyGetKey,
  issuer: string,
  audience: string,
  options?: VerifyAccessJwtOptions & { readonly allowServiceTokens?: false },
): Promise<AccessAuthenticationResult<AccessPersonPrincipal>>;
export async function verifyAccessJwt(
  token: string,
  keyResolver: JWTVerifyGetKey,
  issuer: string,
  audience: string,
  options: VerifyAccessJwtOptions,
): Promise<AccessAuthenticationResult<AccessPrincipal>>;
export async function verifyAccessJwt(
  token: string,
  keyResolver: JWTVerifyGetKey,
  issuer: string,
  audience: string,
  options: VerifyAccessJwtOptions = {},
): Promise<AccessAuthenticationResult<AccessPrincipal>> {
  try {
    const verified = await jwtVerify(token, keyResolver, {
      issuer,
      audience,
      algorithms: ["RS256"],
    });
    const principal =
      parseAccessPrincipal(verified.payload) ??
      (options.allowServiceTokens === true
        ? parseAccessServicePrincipal(verified.payload)
        : undefined);
    return principal ? { ok: true, principal } : { ok: false, error: "access-identity-invalid" };
  } catch {
    return { ok: false, error: "access-token-invalid" };
  }
}

/**
 * Verifies the Access JWT before trusting its subject, email, or display name. Fails closed when
 * the team domain or audience is empty. Resolves to a person unless `allowServiceTokens: true`,
 * which also accepts Access service tokens as `{ kind: "service", subject, commonName }`.
 */
export async function authenticateAccessRequest(
  request: Request,
  env: AccessEnvironment,
  options?: AuthenticateAccessOptions & { readonly allowServiceTokens?: false },
): Promise<AccessAuthenticationResult<AccessPersonPrincipal>>;
export async function authenticateAccessRequest(
  request: Request,
  env: AccessEnvironment,
  options: AuthenticateAccessOptions,
): Promise<AccessAuthenticationResult<AccessPrincipal>>;
export async function authenticateAccessRequest(
  request: Request,
  env: AccessEnvironment,
  options: AuthenticateAccessOptions = {},
): Promise<AccessAuthenticationResult<AccessPrincipal>> {
  if (options.allowLocalIdentity === true) {
    const configuredEmail =
      typeof env.LOCAL_USER_EMAIL === "string" ? env.LOCAL_USER_EMAIL.trim().toLowerCase() : "";
    const email = configuredEmail || "admin@example.test";
    return {
      ok: true,
      principal: {
        kind: "person",
        subject: `local:${email}`,
        email,
        displayName: email.slice(0, email.indexOf("@")),
        local: true,
      },
    };
  }

  const audience = typeof env.ACCESS_AUD === "string" ? env.ACCESS_AUD.trim() : "";
  const teamDomain =
    typeof env.ACCESS_TEAM_DOMAIN === "string" ? env.ACCESS_TEAM_DOMAIN.trim() : "";
  const urls = getAccessUrls(teamDomain);
  if (audience.length === 0 || !urls) {
    return { ok: false, error: "access-configuration-missing" };
  }

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) return { ok: false, error: "access-token-missing" };

  try {
    const certsUrl = urls.certsUrl.href;
    let jwks = remoteJwkSets.get(certsUrl);
    if (!jwks) {
      jwks = createRemoteJWKSet(urls.certsUrl);
      remoteJwkSets.set(certsUrl, jwks);
    }

    const previewAgentAllowed = options.previewAgent === true && env.APP_ENV === "preview";
    const verified = await verifyAccessJwt(token, jwks, urls.issuer, audience, {
      allowServiceTokens: options.allowServiceTokens === true || previewAgentAllowed,
    });
    if (!verified.ok || verified.principal.kind !== "service") return verified;
    if (options.allowServiceTokens === true) return verified;
    const previewAgent = mapServiceTokenToPreviewAgent(verified.principal, env);
    return previewAgent
      ? { ok: true, principal: previewAgent }
      : { ok: false, error: "access-identity-invalid" };
  } catch {
    return { ok: false, error: "access-token-invalid" };
  }
}
