// Pure helpers for tooling/kit/deploy.mjs, kept apart so they can be tested without an account.
import { parseDocument } from "yaml";

/** The two values every Cloudflare call needs. Both Alchemy and `cf` read them from the environment. */
export const CREDENTIAL_NAMES = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];

/** The Worker Alchemy's state store runs as (Alchemy's default name). */
export const STATE_STORE_WORKER = "alchemy-state-store";

/** The Alchemy stage the kit deploys. */
export const STAGE = "prod";

/**
 * Parses a `.env` file: `NAME=value` lines, `#` comments, optional `export `, and values in single
 * or double quotes. Unknown syntax is skipped, never evaluated.
 */
export function parseDotEnv(text) {
  const values = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, "");
    }
    values[match[1]] = value;
  }
  return values;
}

/**
 * The credentials to use: the process environment wins, `.env` fills gaps. Returns the names that
 * are missing or malformed (never the values).
 */
export function resolveCredentials(environment, dotEnv) {
  const resolved = {};
  const problems = [];
  for (const name of CREDENTIAL_NAMES) {
    const value = (environment[name] ?? dotEnv[name] ?? "").trim();
    resolved[name] = value;
    if (value === "") problems.push(`${name} is not set`);
  }
  if (resolved.CLOUDFLARE_ACCOUNT_ID && !/^[0-9a-f]{32}$/.test(resolved.CLOUDFLARE_ACCOUNT_ID)) {
    problems.push("CLOUDFLARE_ACCOUNT_ID is not a 32-character account id");
  }
  if (resolved.CLOUDFLARE_API_TOKEN && resolved.CLOUDFLARE_API_TOKEN.length < 40) {
    problems.push("CLOUDFLARE_API_TOKEN is too short to be an API token");
  }
  return { values: resolved, problems };
}

/** `https://<worker>.<subdomain>.workers.dev`. */
export function workersDevUrl(workerName, subdomain) {
  return `https://${workerName}.${subdomain}.workers.dev`;
}

/** The Worker's immutable id (`tag`) from a script listing, or `undefined`. */
export function workerTagFrom(scripts, name) {
  const script = (scripts ?? []).find((entry) => entry?.id === name);
  return typeof script?.tag === "string" && /^[0-9a-f]{32}$/.test(script.tag)
    ? script.tag
    : undefined;
}

/** The deployment record (apps/web/deployment.json) from the stack's outputs; throws when incomplete. */
export function deploymentRecordFrom(outputs) {
  const text = (key) => (typeof outputs?.[key] === "string" ? outputs[key] : "");
  const record = {
    productionDatabaseId: text("productionDatabaseId"),
    previewDatabaseId: text("previewDatabaseId"),
    accessAudience: text("accessAudience"),
  };
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  if (!uuid.test(record.productionDatabaseId) || !uuid.test(record.previewDatabaseId)) {
    throw new Error("The stack's outputs hold no database ids; the apply may not have finished.");
  }
  if (record.accessAudience !== "" && !/^[0-9a-f]{64}$/.test(record.accessAudience)) {
    throw new Error("The stack's accessAudience output is not an Access AUD tag.");
  }
  return record;
}

/** `2026-11-28T09-30-00Z`: an object-key-safe UTC time for a state export. */
export function exportKey(stack, now = new Date()) {
  const stamp = now
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replaceAll(":", "-");
  return `state/${stack}/${STAGE}/${stamp}.json`;
}

/** Reads the parts of service.yaml the deploy needs. */
export function readManifest(text) {
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length > 0) throw new Error("service.yaml must contain valid YAML.");
  const manifest = document.toJS() ?? {};
  const access = manifest.access ?? {};
  return {
    document,
    id: manifest.id,
    teamDomain: typeof access.teamDomain === "string" ? access.teamDomain.trim() : "",
    adminEmails: Array.isArray(access.adminEmails) ? access.adminEmails : [],
  };
}

/** service.yaml text with `access.<key>` set, comments kept. */
export function withAccessSetting(text, key, value) {
  const document = parseDocument(text, { uniqueKeys: true });
  document.setIn(["access", key], value);
  return document.toString();
}

/** `https://<team>.cloudflareaccess.com` from the organisation's `auth_domain`, or `undefined`. */
export function teamDomainFrom(authDomain) {
  const host = typeof authDomain === "string" ? authDomain.trim().toLowerCase() : "";
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(host)
    ? `https://${host}`
    : undefined;
}

/**
 * The JSON document in captured CLI output. Alchemy can print log lines to stdout before (or after)
 * the JSON, such as "[15:39:04.749] WARN: alchemy 2.0.0-beta.87 is available ..." and
 * "[..] INFO: Cloudflare: using environment variables ...". Those start with `[` too, so this
 * tries each line that starts with `{` or `[` and keeps the first slice that parses as a whole.
 * Returns `undefined` when there is no JSON.
 */
export function parseCapturedJson(raw) {
  if (typeof raw !== "string") return undefined;
  const lines = raw.split(/\r?\n/);
  const opens = [];
  const closes = [];
  lines.forEach((line, index) => {
    if (/^[{[]/.test(line)) opens.push(index);
    if (/[}\]]\s*$/.test(line)) closes.push(index);
  });
  for (const start of opens) {
    for (const end of [...closes].reverse()) {
      if (end < start) break;
      try {
        return JSON.parse(lines.slice(start, end + 1).join("\n"));
      } catch {
        // not this slice
      }
    }
  }
  return undefined;
}

/** The Access login method the kit's sign-in uses: a one-time PIN emailed to the address. */
export const LOGIN_METHOD_TYPE = "onetimepin";

/** The id of the account's One-time PIN login method in an identity-provider listing, or `undefined`. */
export function oneTimePinFrom(providers) {
  const found = (Array.isArray(providers) ? providers : []).find(
    (provider) => provider?.type === LOGIN_METHOD_TYPE,
  );
  return typeof found?.id === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(found.id)
    ? found.id
    : undefined;
}

/**
 * Finds the account's One-time PIN login method, or turns it on after a yes. Only that one login
 * method is read or created; every other identity provider is left as it is.
 *
 * `list()` and `create()` return `{ ok, status, body }` from the Cloudflare API; `confirm(question)`
 * resolves true on a typed yes. When `confirm` is absent (a plan), a missing method is reported,
 * not created. Returns `{ id, created }`, `{ id: undefined, missing: true }` or `{ problem }`.
 */
export async function ensureOneTimePin({ list, create, confirm }) {
  const listing = await list();
  if (!listing.ok) {
    return {
      problem: `could not read the account's login methods (HTTP ${listing.status}). The token needs Access: Organizations, Identity Providers, and Groups: Read.`,
    };
  }
  const existing = oneTimePinFrom(listing.body?.result);
  if (existing) return { id: existing, created: false };
  // A listing that says it has more pages is incomplete: the method may be on a later page, and
  // creating one then would make a second.
  const info = listing.body?.result_info;
  if (info && Number(info.total_pages) > Number(info.page ?? 1)) {
    return {
      problem:
        "the account's login methods came back incomplete (more pages than were read); nothing changed.",
    };
  }
  if (!confirm) return { id: undefined, missing: true };
  if (
    !(await confirm(
      "This account has no One-time PIN login method yet. Sign-in to the app uses it: Access emails a code to the address. Turn it on now? (No other login method is touched.)",
    ))
  ) {
    return { problem: "nothing changed: the app needs the One-time PIN login method." };
  }
  const made = await create({ name: "One-time PIN", type: LOGIN_METHOD_TYPE, config: {} });
  // Only a well-formed id of a onetimepin method counts, whatever else the response holds.
  const id = made.ok ? oneTimePinFrom([made.body?.result]) : undefined;
  if (id === undefined) {
    return {
      problem: `could not turn on the One-time PIN login method (HTTP ${made.status}). Turn it on in the dashboard (Zero Trust > Settings > Authentication > Login methods > Add new > One-time PIN), or give the token Access: Organizations, Identity Providers, and Groups: Edit, then run this again.`,
    };
  }
  return { id, created: true };
}

/**
 * Why the account's Access settings would let someone past the one-time PIN, or `undefined`.
 * With "allow authenticate via WARP" on, a person whose WARP client is enrolled through another
 * identity provider reaches Access applications without signing in again, and Alchemy's Access
 * application has no per-application setting to turn that off. The kit never changes
 * account-wide settings, so it refuses instead.
 */
export function warpBypassProblem(organisation) {
  if (organisation?.allow_authenticate_via_warp !== true) return undefined;
  return "this account lets people sign in to Access applications through the WARP client (Zero Trust > Settings > WARP Client > WARP authentication identity). With it on, a listed person enrolled in WARP through another login method would reach the app without a one-time PIN. Turn that setting off, or use an account where it is off, then run this again. The kit does not change account-wide settings.";
}

/**
 * Every item of a paged Cloudflare listing; `fetchPage(page)` returns `{ ok, status, body }`.
 * Anything short of reading every page it announces (a page cap, an empty page before the last,
 * a page count that is not a number) is reported as not ok, never as a complete listing.
 */
export async function listAllPages(fetchPage, maxPages = 50) {
  const items = [];
  const incomplete = (status) => ({ ok: false, status, body: {} });
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await fetchPage(page);
    if (!response.ok) return { ok: false, status: response.status, body: response.body };
    const result = Array.isArray(response.body?.result) ? response.body.result : [];
    items.push(...result);
    const rawTotal = response.body?.result_info?.total_pages;
    const total = rawTotal === undefined ? 1 : Number(rawTotal);
    if (!Number.isInteger(total) || total < 1)
      return incomplete("a page count that is not a number");
    if (page >= total) return { ok: true, status: 200, body: { result: items } };
    if (result.length === 0) return incomplete(`an empty page ${page} of ${total}`);
  }
  return incomplete(`more than ${maxPages} pages`);
}
