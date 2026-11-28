import { getAccessUrls, parseGroupsClaim, type AccessPersonPrincipal } from "./access.ts";
import type { AppUserRole } from "./directory-values.ts";

/**
 * How an app decides a person's role: from the verified email address in the Access token (the
 * default; lists in `service.yaml` `access`), and optionally from identity-provider groups.
 * Declared per app in `cloudflare.config.ts` through {@link appRolesBinding}; the kit hard-codes no
 * address and no group. Addresses are compared lower-cased, group names exactly.
 */
export interface AppRolePolicy {
  /** Addresses that are app admins, lower-cased. */
  readonly adminEmails: readonly string[];
  /** Addresses that are app members, lower-cased. */
  readonly memberEmails: readonly string[];
  /**
   * Your identity provider's groups whose members are app admins. Optional: they match only when
   * sign-in comes through a login method that sends groups (the kit's One-time PIN sends none).
   */
  readonly adminGroups: readonly string[];
  /** Your identity provider's groups whose members are app members. Optional, as above. */
  readonly memberGroups: readonly string[];
}

/** The input to {@link defineAppRoles}; every list defaults to empty. */
export interface AppRolePolicyInput {
  readonly adminEmails?: readonly string[];
  readonly memberEmails?: readonly string[];
  readonly adminGroups?: readonly string[];
  readonly memberGroups?: readonly string[];
}

const GROUP_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/;
/** ASCII only: lower-casing some non-ASCII letters folds them into ASCII look-alikes (U+212A → k). */
const EMAIL = /^[\x21-\x3f\x41-\x7e]+@[\x21-\x3f\x41-\x7e]+\.[\x21-\x3f\x41-\x7e]+$/;

/** Trims ASCII spaces and tabs only; String#trim would also strip Unicode spaces. */
function trimAsciiSpace(text: string): string {
  return text.replace(/^[ \t]+|[ \t]+$/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseGroupList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const groups: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || !GROUP_NAME.test(entry)) return undefined;
    if (!groups.includes(entry)) groups.push(entry);
  }
  return groups;
}

function parseEmailList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const emails: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") return undefined;
    const raw = trimAsciiSpace(entry);
    if (!EMAIL.test(raw)) return undefined;
    const email = raw.toLowerCase();
    if (!emails.includes(email)) emails.push(email);
  }
  return emails;
}

/**
 * Parses an app role policy. Returns `undefined` for anything malformed: a bad group name or
 * address, or an address or group that is both admin and member. Unknown keys are ignored. A Worker with no valid policy refuses every person (fail closed). A valid policy with
 * no admin address and no admin group is allowed (a fresh copy of the kit), and admits no admin.
 */
export function parseAppRolePolicy(value: unknown): AppRolePolicy | undefined {
  if (!isRecord(value)) return undefined;
  const adminEmails = parseEmailList(value.adminEmails ?? []);
  const memberEmails = parseEmailList(value.memberEmails ?? []);
  const adminGroups = parseGroupList(value.adminGroups ?? []);
  const memberGroups = parseGroupList(value.memberGroups ?? []);
  if (!adminEmails || !memberEmails || !adminGroups || !memberGroups) return undefined;
  if (adminEmails.some((email) => memberEmails.includes(email))) return undefined;
  if (adminGroups.some((group) => memberGroups.includes(group))) return undefined;
  return { adminEmails, memberEmails, adminGroups, memberGroups };
}

/**
 * Checks an app's role policy where it is declared and throws on a malformed one, so a bad
 * `cloudflare.config.ts` fails the build instead of locking everyone out at runtime.
 */
export function defineAppRoles(input: AppRolePolicyInput): AppRolePolicy {
  const policy = parseAppRolePolicy(input);
  if (!policy) {
    throw new Error(
      "defineAppRoles: needs valid email addresses, distinct admin and member addresses and groups, and group names of letters, digits, space, '.', '_' or '-'.",
    );
  }
  return policy;
}

/** Serialises a policy for the `APP_ROLES` text binding; {@link readAppRolePolicy} reads it back. */
export function serializeAppRolePolicy(policy: AppRolePolicy): string {
  return JSON.stringify({
    adminEmails: policy.adminEmails,
    memberEmails: policy.memberEmails,
    adminGroups: policy.adminGroups,
    memberGroups: policy.memberGroups,
  });
}

/** The Worker environment field that carries the app's role policy, as JSON. */
export interface AppRolesEnvironment {
  /** Set from `cloudflare.config.ts` with `appRolesBinding`; empty or malformed refuses everyone. */
  readonly APP_ROLES?: string;
  /** Local development only: comma-separated groups for the local identity (default: the first admin group). */
  readonly LOCAL_USER_GROUPS?: string;
}

/** Reads the role policy from the Worker environment, or `undefined` when it is absent or malformed. */
export function readAppRolePolicy(env: AppRolesEnvironment): AppRolePolicy | undefined {
  const text = typeof env.APP_ROLES === "string" ? env.APP_ROLES.trim() : "";
  if (text.length === 0) return undefined;
  try {
    return parseAppRolePolicy(JSON.parse(text));
  } catch {
    return undefined;
  }
}

/** How a person's role was established. */
export type AppRoleSource = "email" | "group" | "preview-agent" | "local";

/** The outcome of {@link decideAppRole}. */
export type AppRoleDecision =
  | { readonly ok: true; readonly role: AppUserRole; readonly source: AppRoleSource }
  | { readonly ok: false; readonly error: "not-in-allowed-group" };

/**
 * Decides a person's app role from their verified address and their groups. Admin (by address or
 * group) wins over member. Anyone else is refused: there is no default role and no
 * first-user admin.
 */
export function decideAppRole(
  policy: AppRolePolicy,
  identity: { readonly email: string; readonly groups: readonly string[] },
): AppRoleDecision {
  // A non-ASCII address never matches a list: lower-casing could fold it into an ASCII look-alike.
  const raw = trimAsciiSpace(identity.email);
  const email = EMAIL.test(raw) ? raw.toLowerCase() : "";
  if (email !== "" && policy.adminEmails.includes(email))
    return { ok: true, role: "admin", source: "email" };
  if (identity.groups.some((group) => policy.adminGroups.includes(group))) {
    return { ok: true, role: "admin", source: "group" };
  }
  if (email !== "" && policy.memberEmails.includes(email))
    return { ok: true, role: "member", source: "email" };
  if (identity.groups.some((group) => policy.memberGroups.includes(group))) {
    return { ok: true, role: "member", source: "group" };
  }
  return { ok: false, error: "not-in-allowed-group" };
}

/** Why the Access identity lookup could not supply groups. */
export type AccessIdentityLookupError = "identity-lookup-failed" | "identity-mismatch";

/** Result of looking up a person's groups with Access. */
export type AccessGroupsResult =
  | { readonly ok: true; readonly groups: readonly string[] }
  | { readonly ok: false; readonly error: AccessIdentityLookupError };

/** Reads a person's groups from Access when the app token did not carry them. */
export interface AccessGroupLookup {
  /**
   * Looks up the groups of the person `token` belongs to. `identityNonce` keys a short cache;
   * `email` must match the identity Access returns.
   */
  groupsFor(input: {
    readonly token: string;
    readonly identityNonce: string | undefined;
    readonly email: string;
  }): Promise<AccessGroupsResult>;
}

/** Options for {@link createAccessGroupLookup}. */
export interface AccessGroupLookupOptions {
  /** The Access team domain, as in `ACCESS_TEAM_DOMAIN`. */
  readonly teamDomain: string;
  /** Defaults to the global `fetch`. */
  readonly fetch?: (request: Request) => Promise<Response>;
  /** Defaults to `Date.now`. */
  readonly now?: () => number;
  /** How long a lookup is reused for the same identity nonce. Default 60 seconds. */
  readonly cacheMilliseconds?: number;
}

const MAX_CACHED_IDENTITIES = 256;

/** Parses groups and the address from a `get-identity` response body. */
export function parseAccessIdentityGroups(
  body: unknown,
): { readonly email: string; readonly groups: readonly string[] } | undefined {
  if (!isRecord(body) || typeof body.email !== "string") return undefined;
  // ASCII before lower-casing, so a non-ASCII look-alike never folds into a listed address.
  const rawEmail = trimAsciiSpace(body.email);
  if (!EMAIL.test(rawEmail)) return undefined;
  const email = rawEmail.toLowerCase();
  // Generic OIDC claims are under `oidc_fields` (or `custom`); some IdPs fill `groups` directly.
  const candidates = [
    isRecord(body.custom) ? body.custom.groups : undefined,
    isRecord(body.oidc_fields) ? body.oidc_fields.groups : undefined,
    body.groups,
  ];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) continue;
    const groups = parseGroupsClaim(candidate);
    if (!groups) return undefined;
    return { email, groups };
  }
  return { email, groups: [] };
}

/**
 * Builds the `get-identity` lookup: `GET https://<team>/cdn-cgi/access/get-identity` with the
 * person's app token as the `CF_Authorization` cookie. Cloudflare trims `custom` claims above about
 * 1 KB, so this is the authoritative fallback. Lookups are cached per identity nonce (one Access
 * session) for a short time in this isolate; nothing is cached without a nonce.
 */
export function createAccessGroupLookup(options: AccessGroupLookupOptions): AccessGroupLookup {
  const urls = getAccessUrls(options.teamDomain.trim());
  const fetcher = options.fetch ?? ((request: Request) => fetch(request));
  const now = options.now ?? (() => Date.now());
  const ttl = options.cacheMilliseconds ?? 60_000;
  const cache = new Map<string, { readonly expires: number; readonly groups: readonly string[] }>();

  return {
    async groupsFor({ token, identityNonce, email }) {
      if (!urls) return { ok: false, error: "identity-lookup-failed" };
      const cacheKey = identityNonce ? `${identityNonce}\u0000${email}` : undefined;
      if (cacheKey) {
        const cached = cache.get(cacheKey);
        if (cached && cached.expires > now()) return { ok: true, groups: cached.groups };
        cache.delete(cacheKey);
      }

      let body: unknown;
      try {
        const response = await fetcher(
          new Request(new URL("/cdn-cgi/access/get-identity", urls.issuer), {
            headers: { cookie: `CF_Authorization=${token}`, accept: "application/json" },
            redirect: "manual",
          }),
        );
        if (!response.ok) return { ok: false, error: "identity-lookup-failed" };
        body = await response.json();
      } catch {
        return { ok: false, error: "identity-lookup-failed" };
      }

      const identity = parseAccessIdentityGroups(body);
      if (!identity) return { ok: false, error: "identity-lookup-failed" };
      if (identity.email !== email.trim().toLowerCase()) {
        return { ok: false, error: "identity-mismatch" };
      }
      if (cacheKey) {
        if (cache.size >= MAX_CACHED_IDENTITIES) {
          const oldest = cache.keys().next();
          if (!oldest.done) cache.delete(oldest.value);
        }
        cache.set(cacheKey, { expires: now() + ttl, groups: identity.groups });
      }
      return { ok: true, groups: identity.groups };
    },
  };
}

/** Why an {@link AppAdmission} check refused a person who has a role. */
export type AppAdmissionError =
  /** The admission check turned the app off for this person. */
  | "admission-refused"
  /** The admission source could not answer; the request is refused, never waved through. */
  | "admission-unavailable";

/** What an {@link AppAdmission} check is told about a person the role policy admitted. */
export interface AppAdmissionInput {
  readonly principal: AccessPersonPrincipal;
  readonly role: AppUserRole;
  readonly source: AppRoleSource;
  /** The groups the role was decided from; empty for the Preview agent. */
  readonly groups: readonly string[];
}

/** The outcome of an {@link AppAdmission} check. */
export type AppAdmissionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: AppAdmissionError };

/**
 * A further admission check after the role is decided: admission is the group role AND this check.
 * It can only refuse, never grant or raise a role, and it runs only for a person who already has a
 * role. A per-app switch (everyone, a group or a person) plugs in here; with none configured every
 * person with a role is admitted. A check that throws refuses the request.
 */
export interface AppAdmission {
  admit(input: AppAdmissionInput): Promise<AppAdmissionResult>;
}

/** Why {@link authorizeAppRole} refused a person. */
export type AppRoleError =
  | "app-roles-not-configured"
  | "not-in-allowed-group"
  | AccessIdentityLookupError
  | AppAdmissionError;

/**
 * The role a signed-in person holds for this request, or why they are refused. `groups` are the
 * groups the role was decided from (empty for the Preview agent).
 */
export type AppRoleResult =
  | {
      readonly ok: true;
      readonly role: AppUserRole;
      readonly source: AppRoleSource;
      readonly groups: readonly string[];
    }
  | { readonly ok: false; readonly error: AppRoleError };

/** What {@link authorizeAppRole} reads besides the request and principal. */
export interface AuthorizeAppRoleDependencies {
  /** The app's parsed role policy (`readAppRolePolicy(env)`); `undefined` refuses everyone. */
  readonly policy: AppRolePolicy | undefined;
  /** Looks groups up with Access when the token carries none. */
  readonly groupLookup: AccessGroupLookup;
  /** Local development only: groups for the local identity (`LOCAL_USER_GROUPS`). */
  readonly localGroups?: readonly string[];
  /** Further admission after the role (for example a per-app switch); none admits. */
  readonly admission?: AppAdmission;
}

/**
 * Resolves a verified person's app role for this request from their verified address and, when the
 * app uses groups, their identity-provider groups. Call it on every request after
 * `authenticateAccessRequest`. Groups come from the token's `custom.groups` when present, else
 * Access `get-identity` (cached per identity nonce). The Preview agent keeps its configured role;
 * the local identity (development only) uses `localGroups`, by default the first admin group.
 * Admission is that role AND `dependencies.admission` when one is configured (see
 * {@link AppAdmission}); without one, a person with a role is admitted.
 */
export async function authorizeAppRole(
  request: Request,
  principal: AccessPersonPrincipal,
  dependencies: AuthorizeAppRoleDependencies,
): Promise<AppRoleResult> {
  const decided = await decideRequestRole(request, principal, dependencies);
  if (!decided.ok || !dependencies.admission) return decided;
  let admitted: AppAdmissionResult;
  try {
    admitted = await dependencies.admission.admit({
      principal,
      role: decided.role,
      source: decided.source,
      groups: decided.groups,
    });
  } catch {
    return { ok: false, error: "admission-unavailable" };
  }
  return admitted.ok ? decided : admitted;
}

async function decideRequestRole(
  request: Request,
  principal: AccessPersonPrincipal,
  dependencies: AuthorizeAppRoleDependencies,
): Promise<AppRoleResult> {
  if (principal.previewAgent) {
    return { ok: true, role: principal.previewAgent.role, source: "preview-agent", groups: [] };
  }
  const { policy } = dependencies;
  if (!policy) return { ok: false, error: "app-roles-not-configured" };

  if (principal.local) {
    const groups =
      dependencies.localGroups && dependencies.localGroups.length > 0
        ? dependencies.localGroups
        : policy.adminGroups.slice(0, 1);
    // Local development only (BL-501 keeps `principal.local` out of production): with no groups
    // set and no admin group to borrow, the local identity is an admin so `vp run dev` works on a
    // fresh copy whose admin list is still empty.
    if (groups.length === 0) return { ok: true, role: "admin", source: "local", groups };
    const decision = decideAppRole(policy, { email: principal.email, groups });
    return decision.ok ? { ...decision, source: "local", groups } : decision;
  }

  // Groups are always resolved when the token carries none, even when an address decides the
  // role: a later check (an admission check) may refuse by group, and "unknown"
  // must never be read as "none". The lookup is cached per Access session for a minute.
  let groups = principal.groups;
  if (groups === undefined) {
    const token = request.headers.get("cf-access-jwt-assertion");
    if (!token) return { ok: false, error: "identity-lookup-failed" };
    const looked = await dependencies.groupLookup.groupsFor({
      token,
      identityNonce: principal.identityNonce,
      email: principal.email,
    });
    // Without groups the app cannot rule out an admin group or a group an admission check would
    // refuse, and the lookup also confirms the identity, so a failed lookup refuses everyone,
    // listed addresses included (fail closed: a get-identity outage locks the app until it ends).
    if (!looked.ok) return looked;
    groups = looked.groups;
  }
  const decision = decideAppRole(policy, { email: principal.email, groups });
  return decision.ok ? { ...decision, groups } : decision;
}

/** Parses `LOCAL_USER_GROUPS` (comma-separated). */
export function parseLocalUserGroups(value: string | undefined): readonly string[] {
  return (value ?? "")
    .split(",")
    .map((group) => group.trim())
    .filter((group) => group.length > 0);
}

/** Builds the role dependencies from the Worker environment; call it in the Worker's composition root. */
export function composeAppRoleDependencies(
  env: AppRolesEnvironment & { readonly ACCESS_TEAM_DOMAIN?: string },
  options: { readonly groupLookup?: AccessGroupLookup; readonly admission?: AppAdmission } = {},
): AuthorizeAppRoleDependencies {
  return {
    ...(options.admission ? { admission: options.admission } : {}),
    policy: readAppRolePolicy(env),
    groupLookup:
      options.groupLookup ??
      sharedGroupLookup(typeof env.ACCESS_TEAM_DOMAIN === "string" ? env.ACCESS_TEAM_DOMAIN : ""),
    localGroups: parseLocalUserGroups(env.LOCAL_USER_GROUPS),
  };
}

// One lookup (and its nonce cache) per team domain per isolate, like the JWK set cache in access.ts.
const groupLookups = new Map<string, AccessGroupLookup>();

function sharedGroupLookup(teamDomain: string): AccessGroupLookup {
  let lookup = groupLookups.get(teamDomain);
  if (!lookup) {
    lookup = createAccessGroupLookup({ teamDomain });
    groupLookups.set(teamDomain, lookup);
  }
  return lookup;
}

/** HTTP status for a role refusal: 503 when the app or Access is misconfigured or down, else 403. */
export function appRoleErrorStatus(error: AppRoleError): 403 | 503 {
  return error === "app-roles-not-configured" ||
    error === "identity-lookup-failed" ||
    error === "admission-unavailable"
    ? 503
    : 403;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
}

/**
 * The refusal for a person the app does not admit: a short HTML page for a browser navigation,
 * `{ error }` JSON otherwise. Never says which groups would be admitted.
 */
export function appRoleRefusalResponse(
  request: Request,
  error: AppRoleError,
  appName: string,
): Response {
  const status = appRoleErrorStatus(error);
  const headers = { "cache-control": "no-store" };
  const wantsHtml = request.headers.get("accept")?.includes("text/html") ?? false;
  if (!wantsHtml) return Response.json({ error }, { status, headers });

  const name = escapeHtml(appName);
  const [title, message] =
    error === "not-in-allowed-group" || error === "identity-mismatch"
      ? [
          "Not on the list",
          `You are signed in, but your address is not on the list of people who can use ${name}. Ask an administrator to add you.`,
        ]
      : error === "admission-refused"
        ? [
            "Turned off for you",
            `${name} is turned off for you. Ask an administrator if you need it.`,
          ]
        : [
            "Access check unavailable",
            `${name} could not check your access just now. Try again in a minute.`,
          ];
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name} · ${title}</title></head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
  return new Response(html, {
    status,
    headers: { ...headers, "content-type": "text/html; charset=utf-8" },
  });
}
