import { parseDocument } from "yaml";
import type { AppRolePolicyInput } from "./app-roles.ts";

// This module runs at config time in Node, but `cloudflare.config.ts` is also type-checked with the
// Worker's types (no Node types). Declare the two Node facilities it uses instead of importing them.
declare global {
  interface ImportMeta {
    url: string;
  }
}
declare const process: {
  getBuiltinModule(id: "node:fs"): {
    readFileSync(path: URL | string, encoding: "utf8"): string;
  };
};

/**
 * The sign-in settings an app keeps in `service.yaml` under `access`: the Cloudflare Zero Trust
 * team domain and who may use the app. `cloudflare.config.ts` reads them for `ACCESS_TEAM_DOMAIN`
 * and `APP_ROLES`; `alchemy.run.ts` reads the same lists for the Access application's policy, so
 * the Access gate and the app's own role check never disagree. Node only (config time).
 */
export interface SignInSettings {
  /** `https://<team>.cloudflareaccess.com`, or empty while sign-in is not set up (fails closed). */
  readonly teamDomain: string;
  /** The role lists for {@link appRolesBinding}. */
  readonly roles: Required<
    Pick<AppRolePolicyInput, "adminEmails" | "memberEmails" | "adminGroups" | "memberGroups">
  >;
}

/** `https://<team>.cloudflareaccess.com`, the only shape a team domain takes. */
export const TEAM_DOMAIN_PATTERN =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;

/** ASCII only, as in app-roles.ts: lower-casing non-ASCII can fold look-alikes into ASCII. */
const EMAIL = /^[\x21-\x3f\x41-\x7e]+@[\x21-\x3f\x41-\x7e]+\.[\x21-\x3f\x41-\x7e]+$/;
const GROUP_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function list(value: unknown, path: string, pattern: RegExp, lower: boolean): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error(`service.yaml: ${path} must be a list.`);
  const out: string[] = [];
  for (const entry of value) {
    // ASCII spaces and tabs only: String#trim would also strip Unicode spaces.
    const text = typeof entry === "string" ? entry.replace(/^[ \t]+|[ \t]+$/g, "") : "";
    // Test before lower-casing, so a non-ASCII look-alike never becomes a valid address.
    if (!pattern.test(text)) {
      throw new Error(`service.yaml: ${path} has an entry that is not valid.`);
    }
    const normalised = lower ? text.toLowerCase() : text;
    if (!pattern.test(normalised)) {
      throw new Error(`service.yaml: ${path} has an entry that is not valid.`);
    }
    if (!out.includes(normalised)) out.push(normalised);
  }
  return out;
}

/**
 * Parses the `access` block of a service manifest. A missing block means sign-in is not set up:
 * an empty team domain (the Worker answers 503) and empty lists (nobody is admitted). Throws on a
 * malformed block so a bad `service.yaml` fails the build instead of opening or locking the app.
 */
export function parseSignInSettings(manifest: unknown): SignInSettings {
  const access = isRecord(manifest) ? manifest.access : undefined;
  if (access === undefined || access === null) {
    return {
      teamDomain: "",
      roles: { adminEmails: [], memberEmails: [], adminGroups: [], memberGroups: [] },
    };
  }
  if (!isRecord(access)) throw new Error("service.yaml: access must be a mapping.");
  const teamDomain = typeof access.teamDomain === "string" ? access.teamDomain.trim() : "";
  if (access.teamDomain !== undefined && typeof access.teamDomain !== "string") {
    throw new Error("service.yaml: access.teamDomain must be text.");
  }
  if (teamDomain !== "" && !TEAM_DOMAIN_PATTERN.test(teamDomain)) {
    throw new Error(
      "service.yaml: access.teamDomain must be https://<team>.cloudflareaccess.com, or empty.",
    );
  }
  return {
    teamDomain,
    roles: {
      adminEmails: list(access.adminEmails, "access.adminEmails", EMAIL, true),
      memberEmails: list(access.memberEmails, "access.memberEmails", EMAIL, true),
      adminGroups: list(access.adminGroups, "access.adminGroups", GROUP_NAME, false),
      memberGroups: list(access.memberGroups, "access.memberGroups", GROUP_NAME, false),
    },
  };
}

/** Reads and parses the `access` block of the `service.yaml` at `serviceYaml`. */
export function readSignInSettings(serviceYaml: URL | string): SignInSettings {
  const text = process.getBuiltinModule("node:fs").readFileSync(serviceYaml, "utf8");
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length > 0) throw new Error("service.yaml must contain valid YAML.");
  return parseSignInSettings(document.toJS());
}

/** A hostname such as `app.example.com`: lowercase labels, no scheme, port or path. */
export const APP_DOMAIN_PATTERN =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * The app's own hostname from a service manifest's `cloudflare.domain`, or empty when the app is
 * served on workers.dev only. `cloudflare.config.ts` attaches it to the Worker as a custom domain
 * and `alchemy.run.ts` puts the Access application in front of it, so the two never disagree.
 * Throws on a value that is not a hostname.
 */
export function parseAppDomain(manifest: unknown): string {
  const cloudflare = isRecord(manifest) ? manifest.cloudflare : undefined;
  const domain = isRecord(cloudflare) ? cloudflare.domain : undefined;
  if (domain === undefined || domain === null || domain === "") return "";
  if (typeof domain !== "string" || !APP_DOMAIN_PATTERN.test(domain)) {
    throw new Error("service.yaml: cloudflare.domain must be a hostname, such as app.example.com.");
  }
  return domain;
}

/** Reads `cloudflare.domain` from the `service.yaml` at `serviceYaml`. */
export function readAppDomain(serviceYaml: URL | string): string {
  const text = process.getBuiltinModule("node:fs").readFileSync(serviceYaml, "utf8");
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length > 0) throw new Error("service.yaml must contain valid YAML.");
  return parseAppDomain(document.toJS());
}

/**
 * The address domains Access lets sign in, from `service.yaml` `access.emailDomains` (such as
 * `example.com`), lower-cased. Empty: Access admits only the addresses in the role lists. A
 * domain gets a person past Access and no further: the Worker still refuses anyone who is neither
 * in the role lists nor in the app's own list of people. Throws on an entry that is not a domain.
 */
export function parseSignInEmailDomains(manifest: unknown): readonly string[] {
  const access = isRecord(manifest) ? manifest.access : undefined;
  if (!isRecord(access)) return [];
  return list(access.emailDomains, "access.emailDomains", APP_DOMAIN_PATTERN, true);
}

/** Reads `access.emailDomains` from the `service.yaml` at `serviceYaml`. */
export function readSignInEmailDomains(serviceYaml: URL | string): readonly string[] {
  const text = process.getBuiltinModule("node:fs").readFileSync(serviceYaml, "utf8");
  const document = parseDocument(text, { uniqueKeys: true });
  if (document.errors.length > 0) throw new Error("service.yaml must contain valid YAML.");
  return parseSignInEmailDomains(document.toJS());
}
