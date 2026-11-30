// Pure helpers for tooling/kit/deploy.mjs, kept apart so they can be tested without an account.
import { parseDocument } from "yaml";

/** The two values every Cloudflare call needs. Both Alchemy and `cf` read them from the environment. */
export const CREDENTIAL_NAMES = ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"];

/** The Worker Alchemy's state store runs as when service.yaml names no other (Alchemy's default). */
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

/**
 * The address people open: the app's own hostname when service.yaml `cloudflare.domain` sets one,
 * else its workers.dev address.
 */
export function appUrl(workerName, subdomain, domain) {
  return domain ? `https://${domain}` : workersDevUrl(workerName, subdomain);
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

const STATE_STORE_NAME = /^[a-z0-9][a-z0-9_-]{0,53}$/;
const HOSTNAME =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * The state store service.yaml `alchemy.stateStore` selects. `backend: local` is Alchemy's state
 * folder on this machine (`.alchemy/state`), which needs no store in the account. Otherwise it is
 * a store Worker: its name (Alchemy's default when unset) and, optionally, the hostname it is
 * served on instead of workers.dev. alchemy.run.ts reads the same setting. Throws on a malformed
 * value.
 */
export function stateStoreFrom(manifest) {
  const setting = manifest?.alchemy?.stateStore;
  const cloudflare = { backend: "cloudflare", workerName: STATE_STORE_WORKER };
  if (setting === undefined || setting === null) return cloudflare;
  if (typeof setting !== "object" || Array.isArray(setting)) {
    throw new Error("service.yaml alchemy.stateStore must be a mapping.");
  }
  const { backend = "cloudflare", workerName = STATE_STORE_WORKER, domain } = setting;
  if (backend === "local") {
    if (setting.workerName !== undefined || setting.domain !== undefined) {
      throw new Error(
        "service.yaml alchemy.stateStore: backend local takes no workerName or domain.",
      );
    }
    return { backend: "local" };
  }
  if (backend !== "cloudflare") {
    throw new Error("service.yaml alchemy.stateStore.backend must be cloudflare or local.");
  }
  if (typeof workerName !== "string" || !STATE_STORE_NAME.test(workerName)) {
    throw new Error("service.yaml alchemy.stateStore.workerName is not a Worker name.");
  }
  if (domain === undefined || domain === null || domain === "")
    return { backend: "cloudflare", workerName };
  if (typeof domain !== "string" || !HOSTNAME.test(domain)) {
    throw new Error("service.yaml alchemy.stateStore.domain is not a hostname.");
  }
  return { backend: "cloudflare", workerName, domain };
}

/** The app's own hostname from service.yaml `cloudflare.domain`, or `undefined`. Throws when malformed. */
export function appDomainFrom(manifest) {
  const domain = manifest?.cloudflare?.domain;
  if (domain === undefined || domain === null || domain === "") return undefined;
  if (typeof domain !== "string" || !HOSTNAME.test(domain)) {
    throw new Error("service.yaml cloudflare.domain is not a hostname.");
  }
  return domain;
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
    stateStore: stateStoreFrom(manifest),
    domain: appDomainFrom(manifest),
    loginMethod: typeof access.loginMethod === "string" ? access.loginMethod.trim() : "",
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

/**
 * What `alchemy state read <stack>/<stage> --recursive` found, from its exit status and output:
 * `{ state }` with the records, `{ empty: true }` when the stack has no state yet (a first deploy:
 * Alchemy exits 1 saying the path does not exist, or prints an empty document), or `{ problem }`
 * when the read failed for any other reason. A failed read is never taken for an empty state.
 */
export function stateReadOutcome({ status, stdout, stderr }) {
  if (status !== 0) {
    return /path does not exist/i.test(String(stderr ?? ""))
      ? { empty: true }
      : { problem: "the current state could not be read, so it could not be exported" };
  }
  const state = parseCapturedJson(stdout);
  if (state === undefined) {
    return { problem: "the state read printed no JSON, so it could not be exported" };
  }
  if (state === null || Object.keys(state).length === 0) return { empty: true };
  return { state };
}

// One-time PIN: the default sign-in when service.yaml access.loginMethod is empty.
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

// An existing login method: service.yaml access.loginMethod names it.
/** A login method's name as service.yaml `access.loginMethod` may hold it: one line of printable ASCII. */
const LOGIN_METHOD_NAME = /^[\x21-\x7e][\x20-\x7e]{0,119}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Finds the account's existing login method (an Access identity provider) by its name, as
 * service.yaml `access.loginMethod` gives it. Names compare without regard to case or outer
 * spaces. Nothing is created or changed: the deploy only reads the listing.
 *
 * `list()` returns `{ ok, status, body }` from the Cloudflare API, with every page read.
 * Returns `{ id, name, type }` or `{ problem }`.
 */
export async function findLoginMethod({ list, name }) {
  const wanted = typeof name === "string" ? name.trim() : "";
  if (wanted === "") {
    return {
      problem:
        "service.yaml access.loginMethod is empty. Set it to the name of the account's login method (Zero Trust > Settings > Authentication > Login methods), then run this again.",
    };
  }
  if (!LOGIN_METHOD_NAME.test(wanted)) {
    return { problem: "service.yaml access.loginMethod is not a login method's name." };
  }
  const listing = await list();
  if (!listing.ok) {
    return {
      problem: `could not read the account's login methods (HTTP ${listing.status}). The token needs Access: Organizations, Identity Providers, and Groups: Read.`,
    };
  }
  const providers = Array.isArray(listing.body?.result) ? listing.body.result : [];
  const matches = providers.filter(
    (provider) =>
      typeof provider?.name === "string" &&
      provider.name.trim().toLowerCase() === wanted.toLowerCase(),
  );
  if (matches.length === 0) {
    return {
      problem: `this account has no login method named "${wanted}" (service.yaml access.loginMethod). The deploy never creates one; check the name under Zero Trust > Settings > Authentication > Login methods.`,
    };
  }
  if (matches.length > 1) {
    return {
      problem: `this account has ${matches.length} login methods named "${wanted}"; rename one so service.yaml access.loginMethod picks out a single method.`,
    };
  }
  const [found] = matches;
  if (typeof found.id !== "string" || !UUID.test(found.id)) {
    return { problem: `the login method "${wanted}" came back without a well-formed id.` };
  }
  return { id: found.id, name: found.name.trim(), type: String(found.type ?? "") };
}

/**
 * A line to print when the account lets people sign in to Access applications through the WARP
 * client, or `undefined`. A WARP session then stands in for the login method's own sign-in. The
 * app's lists still decide who gets in, so this is a note, not a refusal, and the kit never
 * changes account-wide settings.
 */
export function warpSignInNote(organisation) {
  if (organisation?.allow_authenticate_via_warp !== true) return undefined;
  return "Note: this account lets people sign in to Access applications through the WARP client (Zero Trust > Settings > WARP Client), so an enrolled device may not be asked to sign in again. The lists in service.yaml access still decide who gets in.";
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
