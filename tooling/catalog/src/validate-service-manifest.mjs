import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseDocument } from "yaml";

const ignoredDirectories = new Set([
  ".git",
  ".cloudflare",
  "coverage",
  "dist",
  "fixtures",
  "node_modules",
]);

const repositoryPattern = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9_.-]+$/;
// GitLab nests projects in groups and subgroups: group/subgroup/project.
const gitlabRepositoryPattern =
  /^[A-Za-z0-9](?:[A-Za-z0-9_.-]*[A-Za-z0-9])?(?:\/[A-Za-z0-9_.-]+)+$/;
/** The code hosts a copy of the kit can live on (service.yaml `forge`, default github). */
export const FORGES = ["github", "gitlab"];
const forgeOf = (manifest) => (manifest?.forge === "gitlab" ? "gitlab" : "github");
const repositoryPatternFor = (forge) =>
  forge === "gitlab" ? gitlabRepositoryPattern : repositoryPattern;
const repositoryMessage = (forge) =>
  forge === "gitlab"
    ? "service.repository must be a GitLab group/project path."
    : "service.repository must be a GitHub owner/repository coordinate.";
const aliasPattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const serviceIdPattern = /^[a-z0-9][a-z0-9-]*$/;
const versionPattern = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Rejects missing and unexpected keys in a strict service manifest object. */
function validateExactKeys(value, expectedKeys, path, errors) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    errors.push(`${path} must be an object.`);
    return false;
  }

  const allowed = new Set(expectedKeys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) errors.push(`${path}.${key} is not a recognized field.`);
  }
  for (const key of expectedKeys) {
    if (!Object.hasOwn(value, key)) errors.push(`${path}.${key} is required.`);
  }

  return true;
}

const appIdPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const baselineLifecycles = ["incubating", "active", "deprecated"];

/** Notes about a manifest that is valid but on a deprecated schema; never failures. */
export function serviceManifestWarnings(manifest) {
  if (
    manifest !== null &&
    typeof manifest === "object" &&
    [1, 2].includes(manifest.schemaVersion)
  ) {
    return [
      `service.schemaVersion ${manifest.schemaVersion} is deprecated; move to schema 3 (see docs/baseline.md, skills/align-app).`,
    ];
  }
  return [];
}

function validateRepositoryAndConfig(manifest, projectRoot, errors) {
  const forge = forgeOf(manifest);
  if (
    typeof manifest.repository !== "string" ||
    !repositoryPatternFor(forge).test(manifest.repository)
  ) {
    errors.push(repositoryMessage(forge));
  }
  if (
    validateExactKeys(
      manifest.cloudflare,
      [
        "configPath",
        "deploymentOwner",
        ...["domain", "accountId"].filter((key) => Object.hasOwn(manifest.cloudflare ?? {}, key)),
      ],
      "service.cloudflare",
      errors,
    )
  ) {
    const configPath = manifest.cloudflare.configPath;
    if (typeof configPath !== "string" || configPath.length === 0) {
      errors.push("service.cloudflare.configPath must be a non-empty relative path.");
    } else if (isAbsolute(configPath)) {
      errors.push("service.cloudflare.configPath must be a relative path.");
    } else {
      const relativeConfigPath = relative(projectRoot, resolve(projectRoot, configPath));
      if (
        relativeConfigPath === ".." ||
        relativeConfigPath.startsWith(`..${sep}`) ||
        relativeConfigPath.startsWith(sep)
      ) {
        errors.push("service.cloudflare.configPath must stay inside the repository.");
      }
    }
    if (
      Object.hasOwn(manifest.cloudflare, "accountId") &&
      (typeof manifest.cloudflare.accountId !== "string" ||
        !/^[a-f0-9]{32}$/.test(manifest.cloudflare.accountId))
    ) {
      errors.push(
        "service.cloudflare.accountId must be a 32-character lowercase hexadecimal account id.",
      );
    }
    if (
      Object.hasOwn(manifest.cloudflare, "domain") &&
      manifest.cloudflare.domain !== "" &&
      (typeof manifest.cloudflare.domain !== "string" ||
        !/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(
          manifest.cloudflare.domain,
        ))
    ) {
      errors.push("service.cloudflare.domain must be a hostname, or empty.");
    }
    if (manifest.cloudflare.deploymentOwner !== "alchemy") {
      errors.push("service.cloudflare.deploymentOwner must be alchemy for this template.");
    }
  }
}

/** Validates a parsed schema 3 service.yaml (the baseline identity record) against docs/baseline.md. */
export function validateServiceManifestV3(manifest, projectRoot = process.cwd()) {
  const errors = [];
  const required = [
    "schemaVersion",
    "id",
    "app",
    "kind",
    "repository",
    "lifecycle",
    "baseline",
    "cloudflare",
  ];
  const optional = [
    "brand",
    "doppler",
    "template",
    "alchemy",
    "migrations",
    "frame",
    "access",
    "forge",
    "addons",
  ];
  const present = required.concat(optional.filter((key) => Object.hasOwn(manifest, key)));
  if (!validateExactKeys(manifest, present, "service", errors)) return errors;

  if (typeof manifest.id !== "string" || !serviceIdPattern.test(manifest.id)) {
    errors.push("service.id must be a stable lowercase slug.");
  }
  if (typeof manifest.app !== "string" || !appIdPattern.test(manifest.app)) {
    errors.push("service.app must be a lowercase kebab-case app id.");
  }
  if (!["web", "service"].includes(manifest.kind)) {
    errors.push("service.kind must be web or service.");
  }
  if (!baselineLifecycles.includes(manifest.lifecycle)) {
    errors.push("service.lifecycle must be incubating, active, or deprecated.");
  }
  if (Object.hasOwn(manifest, "forge") && !FORGES.includes(manifest.forge)) {
    errors.push("service.forge must be github or gitlab.");
  }
  if (validateExactKeys(manifest.baseline, ["version"], "service.baseline", errors)) {
    if (
      typeof manifest.baseline.version !== "string" ||
      !versionPattern.test(manifest.baseline.version)
    ) {
      errors.push("service.baseline.version must be a semantic version.");
    }
  }
  if (manifest.kind === "web" && !Object.hasOwn(manifest, "brand")) {
    errors.push("service.brand is required for a web app.");
  }
  if (Object.hasOwn(manifest, "brand")) validateBrand(manifest, errors, projectRoot);
  if (Object.hasOwn(manifest, "template")) validateTemplate(manifest, errors);
  if (Object.hasOwn(manifest, "alchemy")) validateAlchemy(manifest.alchemy, errors, manifest.id);
  if (Object.hasOwn(manifest, "frame")) validateFrame(manifest.frame, errors);
  if (Object.hasOwn(manifest, "access")) validateAccess(manifest.access, errors);
  if (Object.hasOwn(manifest, "addons")) validateAddons(manifest.addons, errors);
  if (Object.hasOwn(manifest, "migrations")) validateMigrations(manifest.migrations, errors);
  if (
    Object.hasOwn(manifest, "doppler") &&
    validateExactKeys(manifest.doppler, ["project", "config"], "service.doppler", errors)
  ) {
    for (const key of ["project", "config"]) {
      if (typeof manifest.doppler[key] !== "string" || !aliasPattern.test(manifest.doppler[key])) {
        errors.push(`service.doppler.${key} must be a name, never a credential value.`);
      }
    }
  }
  validateRepositoryAndConfig(manifest, projectRoot, errors);
  return errors;
}

/** Validates a parsed service.yaml: schema 3 strictly, schemas 1 and 2 by their older rules. */
export function validateServiceManifest(manifest, projectRoot = process.cwd()) {
  if (manifest !== null && typeof manifest === "object" && manifest.schemaVersion === 3) {
    return validateServiceManifestV3(manifest, projectRoot);
  }
  if (manifest !== null && typeof manifest === "object" && manifest.schemaVersion === 1) {
    const errors = [];
    if (typeof manifest.id !== "string" || !serviceIdPattern.test(manifest.id)) {
      errors.push("service.id must be a stable lowercase slug.");
    }
    if (typeof manifest.repository !== "string" || !repositoryPattern.test(manifest.repository)) {
      errors.push("service.repository must be a GitHub owner/repository coordinate.");
    }
    return errors;
  }
  return validateServiceManifestV2(manifest, projectRoot);
}

const themeIdPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function validateBrand(manifest, errors, projectRoot) {
  const brandKeys = ["name", "tile"].concat(
    ["family", "theme", "credit"].filter(
      (key) =>
        manifest.brand && typeof manifest.brand === "object" && Object.hasOwn(manifest.brand, key),
    ),
  );
  if (validateExactKeys(manifest.brand, brandKeys, "service.brand", errors)) {
    if (Object.hasOwn(manifest.brand, "credit")) {
      const credit = manifest.brand.credit;
      const valid =
        credit === false ||
        (credit !== null &&
          typeof credit === "object" &&
          typeof credit.label === "string" &&
          credit.label.trim() !== "" &&
          typeof credit.href === "string" &&
          /^https:\/\/[^\s"<>]+$/.test(credit.href) &&
          Object.keys(credit).every((key) => ["label", "href"].includes(key)));
      if (!valid) {
        errors.push("service.brand.credit must be false or { label, href } with an https address.");
      }
    }
    if (Object.hasOwn(manifest.brand, "theme")) {
      const theme = manifest.brand.theme;
      if (typeof theme !== "string" || !themeIdPattern.test(theme)) {
        errors.push("service.brand.theme must be a lowercase kebab-case theme id.");
      } else {
        // Checked where the theme folders live (the kit and apps copied from it), not in a monorepo
        // whose app folder holds only its own files.
        const themes = resolve(projectRoot, "packages/ui/themes");
        if (existsSync(themes) && !existsSync(resolve(themes, theme, "tokens.json"))) {
          errors.push(
            `service.brand.theme "${theme}" has no packages/ui/themes/${theme}/tokens.json.`,
          );
        }
      }
    }
    if (
      Object.hasOwn(manifest.brand, "family") &&
      (typeof manifest.brand.family !== "string" || manifest.brand.family.trim() === "")
    ) {
      errors.push("service.brand.family must be a non-empty name when set.");
    }
    if (typeof manifest.brand.name !== "string" || manifest.brand.name.trim() === "") {
      errors.push("service.brand.name must be the app's display name.");
    }
    if (typeof manifest.brand.tile !== "string" || !/^[a-z]$/.test(manifest.brand.tile)) {
      errors.push("service.brand.tile must be one lowercase letter a-z.");
    }
  }
}

/** Validates `migrations.appliedBeforeBaseline`: applied files that share a number (BL-202). */
function validateMigrations(migrations, errors) {
  if (migrations === null || typeof migrations !== "object" || Array.isArray(migrations)) {
    errors.push("service.migrations must be an object.");
    return;
  }
  for (const key of Object.keys(migrations)) {
    if (key !== "appliedBeforeBaseline")
      errors.push(`service.migrations.${key} is not a recognized field.`);
  }
  const list = migrations.appliedBeforeBaseline;
  if (list === undefined) return;
  if (
    !Array.isArray(list) ||
    list.some((item) => typeof item !== "string" || !/^\d+_[^/]+\.sql$/.test(item))
  ) {
    errors.push(
      "service.migrations.appliedBeforeBaseline must be a list of migration file names (<number>_<name>.sql).",
    );
  }
}

const teamDomainPattern = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const accessEmailPattern = /^[\x21-\x3f\x41-\x7e]+@[\x21-\x3f\x41-\x7e]+\.[\x21-\x3f\x41-\x7e]+$/;
const accessGroupPattern = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/;
const accessDomainPattern =
  /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * Validates `access`: the Zero Trust team domain (empty while sign-in is not set up) and the role
 * lists that the Alchemy stack (`alchemy.run.ts`) reads (BL-205, BL-502).
 */
function validateAccess(access, errors) {
  const keys = ["teamDomain", "adminEmails", "memberEmails", "adminGroups", "memberGroups"];
  // Optional: the name of the account's login method the Access application allows.
  const hasLoginMethod =
    access !== null && typeof access === "object" && Object.hasOwn(access, "loginMethod");
  // Optional: address domains the Access application admits; the Worker still decides who is in.
  const hasEmailDomains =
    access !== null && typeof access === "object" && Object.hasOwn(access, "emailDomains");
  if (
    !validateExactKeys(
      access,
      [
        ...keys,
        ...(hasLoginMethod ? ["loginMethod"] : []),
        ...(hasEmailDomains ? ["emailDomains"] : []),
      ],
      "service.access",
      errors,
    )
  )
    return;
  if (
    hasEmailDomains &&
    (!Array.isArray(access.emailDomains) ||
      !access.emailDomains.every(
        (entry) => typeof entry === "string" && accessDomainPattern.test(entry.trim()),
      ))
  ) {
    errors.push("service.access.emailDomains must be a list of domains, such as example.com.");
  }
  if (
    hasLoginMethod &&
    (typeof access.loginMethod !== "string" ||
      (access.loginMethod !== "" &&
        !/^[\x21-\x7e][\x20-\x7e]{0,119}$/.test(access.loginMethod.trim())))
  ) {
    errors.push("service.access.loginMethod must be a login method's name, or empty.");
  }
  if (
    typeof access.teamDomain !== "string" ||
    (access.teamDomain !== "" && !teamDomainPattern.test(access.teamDomain))
  ) {
    errors.push("service.access.teamDomain must be https://<team>.cloudflareaccess.com, or empty.");
  }
  const lists = {
    adminEmails: accessEmailPattern,
    memberEmails: accessEmailPattern,
    adminGroups: accessGroupPattern,
    memberGroups: accessGroupPattern,
  };
  for (const [key, pattern] of Object.entries(lists)) {
    const value = access[key];
    if (
      !Array.isArray(value) ||
      !value.every((entry) => typeof entry === "string" && pattern.test(entry.trim()))
    ) {
      errors.push(`service.access.${key} must be a list of valid entries.`);
    }
  }
  const lower = (value) =>
    Array.isArray(value) ? value.map((entry) => String(entry).trim().toLowerCase()) : [];
  if (lower(access.adminEmails).some((email) => lower(access.memberEmails).includes(email))) {
    errors.push("service.access lists an address as both admin and member.");
  }
  if (
    Array.isArray(access.adminGroups) &&
    Array.isArray(access.memberGroups) &&
    access.adminGroups.some((group) => access.memberGroups.includes(group))
  ) {
    errors.push("service.access lists a group as both admin and member.");
  }
}

/** The add-on names the kit reserves in `service.yaml` `addons` (docs/upgrades.md). Nothing acts on them yet. */
export const RESERVED_ADDONS = ["intentUi", "underTheHood"];
const routePathPattern = /^\/(?!\/)[^\s?#]*$/;

/**
 * Validates `addons`: option names reserved so later add-ons arrive without a breaking change. The map and
 * every key in it are optional. `intentUi.pages` lists route paths that start with `/`;
 * `underTheHood.enabled` is true or false and counts as false when left out. No other add-on name is accepted.
 */
function validateAddons(addons, errors) {
  if (addons === null || typeof addons !== "object" || Array.isArray(addons)) {
    errors.push("service.addons must be an object.");
    return;
  }
  for (const key of Object.keys(addons)) {
    if (!RESERVED_ADDONS.includes(key)) {
      errors.push(
        `service.addons.${key} is not a reserved add-on name. The reserved names are ${RESERVED_ADDONS.join(" and ")}; no other add-on can be set until the kit reserves its name.`,
      );
    }
  }
  if (Object.hasOwn(addons, "intentUi")) {
    const intentUi = addons.intentUi;
    if (intentUi === null || typeof intentUi !== "object" || Array.isArray(intentUi)) {
      errors.push("service.addons.intentUi must be an object.");
    } else {
      for (const key of Object.keys(intentUi)) {
        if (key !== "pages")
          errors.push(`service.addons.intentUi.${key} is not a recognized field.`);
      }
      if (Object.hasOwn(intentUi, "pages")) {
        if (!Array.isArray(intentUi.pages)) {
          errors.push("service.addons.intentUi.pages must be a list of route paths.");
        } else {
          intentUi.pages.forEach((page, index) => {
            if (typeof page !== "string" || !routePathPattern.test(page)) {
              errors.push(
                `service.addons.intentUi.pages[${index}] must be a route path that starts with / (no query, fragment or spaces).`,
              );
            }
          });
        }
      }
    }
  }
  if (Object.hasOwn(addons, "underTheHood")) {
    const underTheHood = addons.underTheHood;
    if (underTheHood === null || typeof underTheHood !== "object" || Array.isArray(underTheHood)) {
      errors.push("service.addons.underTheHood must be an object.");
    } else {
      for (const key of Object.keys(underTheHood)) {
        if (key !== "enabled") {
          errors.push(`service.addons.underTheHood.${key} is not a recognized field.`);
        }
      }
      if (Object.hasOwn(underTheHood, "enabled") && typeof underTheHood.enabled !== "boolean") {
        errors.push("service.addons.underTheHood.enabled must be true or false.");
      }
    }
  }
}

/** The add-ons with their defaults filled in: Intent UI on no pages, "under the hood" off. Reserved; unused. */
export function resolveAddons(manifest) {
  const addons = manifest?.addons ?? {};
  return {
    intentUi: { pages: [...(addons.intentUi?.pages ?? [])] },
    underTheHood: { enabled: addons.underTheHood?.enabled ?? false },
  };
}

/**
 * Validates `frame`: the assistant panel's one origin, its optional lock in code, and the asset register's
 * address (BL-304, BL-505). `frame.assistant` is `{ origin, enabled? }`; the older
 * `frame.dockOrigin` is still accepted in its place, never beside it. Origins and the asset register's address
 * are text and may be empty. An origin is https, a host, an optional port and nothing after it.
 */
function validateFrame(frame, errors) {
  const originKey = Object.hasOwn(frame ?? {}, "assistant") ? "assistant" : "dockOrigin";
  if (!validateExactKeys(frame, [originKey, "atlasUrl"], "service.frame", errors)) return;
  let originPath = "service.frame.dockOrigin";
  let originValue = frame.dockOrigin;
  if (originKey === "assistant") {
    originPath = "service.frame.assistant.origin";
    const assistant = frame.assistant;
    const keys =
      assistant !== null && typeof assistant === "object" && !Array.isArray(assistant)
        ? Object.keys(assistant)
        : undefined;
    if (keys === undefined) {
      errors.push("service.frame.assistant must be an object.");
      originValue = "";
    } else {
      for (const key of keys) {
        if (key !== "origin" && key !== "enabled") {
          errors.push(`service.frame.assistant.${key} is not a recognized field.`);
        }
      }
      if (!keys.includes("origin")) errors.push("service.frame.assistant.origin is required.");
      if (Object.hasOwn(assistant, "enabled") && typeof assistant.enabled !== "boolean") {
        errors.push("service.frame.assistant.enabled must be true or false, or left out.");
      }
      originValue = assistant.origin;
    }
  }
  if (originValue !== undefined && typeof originValue !== "string") {
    errors.push(`${originPath} must be text.`);
  }
  if (Object.hasOwn(frame, "atlasUrl") && typeof frame.atlasUrl !== "string") {
    errors.push("service.frame.atlasUrl must be text.");
  }
  const origin = typeof originValue === "string" ? originValue.trim() : "";
  if (origin !== "") {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      parsed = undefined;
    }
    const oneOrigin =
      parsed !== undefined &&
      parsed.origin === origin &&
      parsed.protocol === "https:" &&
      parsed.hostname !== "localhost" &&
      !/^[\d.]+$/.test(parsed.hostname) &&
      /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(parsed.hostname);
    if (!oneOrigin) {
      errors.push(
        `${originPath} must be one origin (https, a host that is not local, an optional port, nothing after it) or empty.`,
      );
    }
  }
  const atlas = typeof frame.atlasUrl === "string" ? frame.atlasUrl.trim() : "";
  if (atlas !== "" && !/^https:\/\/[^\s/]+/.test(atlas)) {
    errors.push("service.frame.atlasUrl must be an https address or empty.");
  }
}

/** Validates `alchemy.stateStore`: the app's own state store Worker and its hostname (docs/state.md). */
function validateStateStore(stateStore, errors) {
  if (stateStore === null || typeof stateStore !== "object" || Array.isArray(stateStore)) {
    errors.push("service.alchemy.stateStore must be an object.");
    return;
  }
  for (const key of Object.keys(stateStore)) {
    if (!["backend", "workerName", "domain"].includes(key)) {
      errors.push(`service.alchemy.stateStore.${key} is not a recognized field.`);
    }
  }
  if (Object.hasOwn(stateStore, "backend")) {
    if (!["cloudflare", "local"].includes(stateStore.backend)) {
      errors.push("service.alchemy.stateStore.backend must be cloudflare or local.");
    } else if (
      stateStore.backend === "local" &&
      (Object.hasOwn(stateStore, "workerName") || Object.hasOwn(stateStore, "domain"))
    ) {
      errors.push("service.alchemy.stateStore: backend local takes no workerName or domain.");
    }
  }
  if (
    Object.hasOwn(stateStore, "workerName") &&
    (typeof stateStore.workerName !== "string" ||
      !/^[a-z0-9][a-z0-9_-]{0,53}$/.test(stateStore.workerName))
  ) {
    errors.push("service.alchemy.stateStore.workerName must be a Worker name.");
  }
  if (
    Object.hasOwn(stateStore, "domain") &&
    (typeof stateStore.domain !== "string" ||
      !/^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(
        stateStore.domain,
      ))
  ) {
    errors.push("service.alchemy.stateStore.domain must be a hostname.");
  }
}

/** Validates `alchemy.external`: bindings whose resource another stack declares (BL-602). */
function validateAlchemy(alchemy, errors, id) {
  if (alchemy === null || typeof alchemy !== "object" || Array.isArray(alchemy)) {
    errors.push("service.alchemy must be an object.");
    return;
  }
  for (const key of Object.keys(alchemy)) {
    if (!["external", "stateStore", "adoptWorker"].includes(key)) {
      errors.push(`service.alchemy.${key} is not a recognized field.`);
    }
  }
  if (Object.hasOwn(alchemy, "stateStore")) validateStateStore(alchemy.stateStore, errors);
  // The one explicit choice that lets the first 2.0 plan of a 1.x app take over its Worker
  // (docs/state.md): it must be the service id, because only the production Worker is named that.
  if (Object.hasOwn(alchemy, "adoptWorker") && alchemy.adoptWorker !== id) {
    errors.push("service.alchemy.adoptWorker must equal service.id, the production Worker's name.");
  }
  if (!Object.hasOwn(alchemy, "external")) return;
  if (!Array.isArray(alchemy.external)) {
    errors.push("service.alchemy.external must be a list.");
    return;
  }
  const seenBindings = new Set();
  alchemy.external.forEach((entry, index) => {
    const path = `service.alchemy.external[${index}]`;
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      errors.push(`${path} must be an object with binding and owner.`);
      return;
    }
    for (const key of Object.keys(entry)) {
      if (!["binding", "owner", "reason"].includes(key)) {
        errors.push(`${path}.${key} is not a recognized field.`);
      }
    }
    for (const key of ["binding", "owner"]) {
      if (typeof entry[key] !== "string" || entry[key].trim() === "") {
        errors.push(`${path}.${key} must be a non-empty string.`);
      }
    }
    if (Object.hasOwn(entry, "reason") && typeof entry.reason !== "string") {
      errors.push(`${path}.reason must be a string when set.`);
    }
    if (typeof entry.binding === "string") {
      if (seenBindings.has(entry.binding))
        errors.push(`${path}.binding "${entry.binding}" is listed twice.`);
      seenBindings.add(entry.binding);
    }
  });
}

function validateTemplate(manifest, errors) {
  if (validateExactKeys(manifest.template, ["id", "version"], "service.template", errors)) {
    if (typeof manifest.template.id !== "string" || !serviceIdPattern.test(manifest.template.id)) {
      errors.push("service.template.id must be a stable lowercase slug.");
    }
    if (
      typeof manifest.template.version !== "string" ||
      !versionPattern.test(manifest.template.version)
    ) {
      errors.push("service.template.version must be a semantic version.");
    }
  }
}

/** Validates a parsed schema 2 service.yaml (deprecated; read-only support). */
function validateServiceManifestV2(manifest, projectRoot) {
  const errors = [];
  const required = [
    "schemaVersion",
    "id",
    "repository",
    "lifecycle",
    "template",
    "brand",
    "cloudflare",
  ];
  const optional = ["secrets"];
  if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
    return ["service must be an object."];
  }
  const present = required.concat(optional.filter((key) => Object.hasOwn(manifest, key)));
  if (!validateExactKeys(manifest, present, "service", errors)) return errors;

  if (manifest.schemaVersion !== 2)
    errors.push("service.schemaVersion must be 3 (1 and 2 are deprecated).");
  if (typeof manifest.id !== "string" || !serviceIdPattern.test(manifest.id)) {
    errors.push("service.id must be a stable lowercase slug.");
  }
  if (typeof manifest.repository !== "string" || !repositoryPattern.test(manifest.repository)) {
    errors.push("service.repository must be a GitHub owner/repository coordinate.");
  }
  if (!["incubating", "active", "paused", "archived"].includes(manifest.lifecycle)) {
    errors.push("service.lifecycle must be incubating, active, paused, or archived.");
  }

  if (validateExactKeys(manifest.template, ["id", "version"], "service.template", errors)) {
    if (typeof manifest.template.id !== "string" || !serviceIdPattern.test(manifest.template.id)) {
      errors.push("service.template.id must be a stable lowercase slug.");
    }
    if (
      typeof manifest.template.version !== "string" ||
      !versionPattern.test(manifest.template.version)
    ) {
      errors.push("service.template.version must be a semantic version.");
    }
  }

  const brandKeys = ["name", "tile"].concat(
    manifest.brand && typeof manifest.brand === "object" && Object.hasOwn(manifest.brand, "family")
      ? ["family"]
      : [],
  );
  if (validateExactKeys(manifest.brand, brandKeys, "service.brand", errors)) {
    if (
      Object.hasOwn(manifest.brand, "family") &&
      (typeof manifest.brand.family !== "string" || manifest.brand.family.trim() === "")
    ) {
      errors.push("service.brand.family must be a non-empty name when set.");
    }
    if (typeof manifest.brand.name !== "string" || manifest.brand.name.trim() === "") {
      errors.push("service.brand.name must be the app's display name.");
    }
    if (typeof manifest.brand.tile !== "string" || !/^[a-z]$/.test(manifest.brand.tile)) {
      errors.push("service.brand.tile must be one lowercase letter a-z.");
    }
  }

  if (
    validateExactKeys(
      manifest.cloudflare,
      ["configPath", "deploymentOwner"],
      "service.cloudflare",
      errors,
    )
  ) {
    const configPath = manifest.cloudflare.configPath;
    if (typeof configPath !== "string" || configPath.length === 0) {
      errors.push("service.cloudflare.configPath must be a non-empty relative path.");
    } else if (isAbsolute(configPath)) {
      errors.push("service.cloudflare.configPath must be a relative path.");
    } else {
      const absoluteConfigPath = resolve(projectRoot, configPath);
      const relativeConfigPath = relative(projectRoot, absoluteConfigPath);
      if (
        relativeConfigPath === ".." ||
        relativeConfigPath.startsWith(`..${sep}`) ||
        relativeConfigPath.startsWith(sep)
      ) {
        errors.push("service.cloudflare.configPath must stay inside the repository.");
      }
    }
    if (manifest.cloudflare.deploymentOwner !== "alchemy") {
      errors.push("service.cloudflare.deploymentOwner must be alchemy for this template.");
    }
  }

  if (
    Object.hasOwn(manifest, "secrets") &&
    validateExactKeys(
      manifest.secrets,
      ["provider", "project", "config"],
      "service.secrets",
      errors,
    )
  ) {
    if (manifest.secrets.provider !== "doppler") {
      errors.push("service.secrets.provider must be doppler.");
    }
    for (const key of ["project", "config"]) {
      if (typeof manifest.secrets[key] !== "string" || !aliasPattern.test(manifest.secrets[key])) {
        errors.push(`service.secrets.${key} must be a name, never a credential value.`);
      }
    }
  }

  return errors;
}

/** Parses service.yaml while rejecting YAML syntax errors and duplicate keys. */
export function parseServiceManifest(source) {
  const document = parseDocument(source, { uniqueKeys: true });
  const errors = document.errors.map((error) => error.message);
  if (errors.length > 0) return { manifest: undefined, errors };

  const manifest = document.toJS();
  return { manifest, errors: [] };
}

/** Extracts an owner/repository coordinate from a GitHub origin without exposing credentials. */
export function getGitHubRepositoryCoordinate(remoteUrl) {
  return getRepositoryCoordinate(remoteUrl, "github");
}

/**
 * Extracts the repository coordinate from a git origin without exposing credentials. On github
 * the host must be github.com; on gitlab any host is accepted (self-managed GitLab servers), and the
 * path may nest groups: `git@host:group/project.git`, `ssh://git@host/group/project`,
 * `https://host/group/project`.
 */
export function getRepositoryCoordinate(remoteUrl, forge = "github") {
  let host;
  let coordinate;
  const scp = /^[A-Za-z0-9_.-]+@([A-Za-z0-9.-]+):(.+)$/.exec(remoteUrl);
  if (scp && !remoteUrl.includes("://")) {
    host = scp[1];
    coordinate = scp[2];
  } else {
    try {
      const parsedUrl = new URL(remoteUrl);
      if (!["https:", "ssh:"].includes(parsedUrl.protocol)) return undefined;
      host = parsedUrl.hostname;
      coordinate = parsedUrl.pathname.replace(/^\//, "");
    } catch {
      return undefined;
    }
  }
  if (forge === "github" && host.toLowerCase() !== "github.com") return undefined;
  coordinate = coordinate.replace(/\.git$/i, "").replace(/\/$/, "");
  return repositoryPatternFor(forge).test(coordinate) ? coordinate : undefined;
}

async function findServiceManifestPaths(directory) {
  const paths = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      if (!ignoredDirectories.has(entry.name)) {
        paths.push(...(await findServiceManifestPaths(entryPath)));
      }
    } else if (entry.isFile() && entry.name === "service.yaml") {
      paths.push(entryPath);
    }
  }
  return paths;
}

function getOriginRepositoryCoordinate(projectRoot) {
  let remoteUrl;
  try {
    remoteUrl = execFileSync("git", ["remote", "get-url", "origin"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return { coordinate: undefined, configured: false };
  }

  return { remoteUrl, configured: true };
}

async function main() {
  const projectRoot = process.cwd();
  const manifestPaths = await findServiceManifestPaths(projectRoot);
  const issues = [];
  const serviceIds = new Map();
  const appIds = new Map();
  const warnings = [];
  const origin = getOriginRepositoryCoordinate(projectRoot);

  if (manifestPaths.length === 0) {
    console.error("Catalog validation failed: no service.yaml manifest was found.");
    process.exitCode = 1;
    return;
  }

  const origins = [];

  for (const manifestPath of manifestPaths) {
    const relativePath = relative(projectRoot, manifestPath);
    const parsed = parseServiceManifest(await readFile(manifestPath, "utf8"));
    if (parsed.errors.length > 0) {
      issues.push(...parsed.errors.map((error) => `${relativePath}: ${error}`));
      continue;
    }

    const manifest = parsed.manifest;
    if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) {
      issues.push(`${relativePath}: service manifest root must be an object.`);
      continue;
    }

    issues.push(
      ...validateServiceManifest(manifest, projectRoot).map((error) => `${relativePath}: ${error}`),
    );

    warnings.push(
      ...serviceManifestWarnings(manifest).map((warning) => `${relativePath}: ${warning}`),
    );
    if (typeof manifest.app === "string") {
      const priorApp = appIds.get(manifest.app);
      if (priorApp) {
        issues.push(
          `${relativePath}: duplicate app "${manifest.app}" also appears in ${priorApp} (BL-102).`,
        );
      } else {
        appIds.set(manifest.app, relativePath);
      }
    }

    if (typeof manifest.id === "string") {
      const priorPath = serviceIds.get(manifest.id);
      if (priorPath) {
        issues.push(
          `${relativePath}: duplicate service id "${manifest.id}" also appears in ${priorPath}.`,
        );
      } else {
        serviceIds.set(manifest.id, relativePath);
      }
    }

    if (origin.configured) {
      const forge = forgeOf(manifest);
      const forgeName = forge === "gitlab" ? "GitLab" : "GitHub";
      const coordinate = getRepositoryCoordinate(origin.remoteUrl, forge);
      if (!coordinate) {
        issues.push(
          `${relativePath}: the git origin must point to a ${forgeName} repository (service.yaml forge: ${forge}).`,
        );
      } else {
        origins.push(`${forgeName} origin ${coordinate}`);
        if (
          typeof manifest.repository === "string" &&
          manifest.repository.toLowerCase() !== coordinate.toLowerCase()
        ) {
          issues.push(
            `${relativePath}: repository ${manifest.repository} does not match ${forgeName} origin ${coordinate}.`,
          );
        }
      }
    }

    if (typeof manifest.cloudflare?.configPath === "string") {
      const configPath = resolve(projectRoot, manifest.cloudflare.configPath);
      try {
        await readFile(configPath);
      } catch {
        issues.push(
          `${relativePath}: the Alchemy stack file ${manifest.cloudflare.configPath} does not exist.`,
        );
      }
    }
  }

  for (const warning of warnings) console.warn(`Deprecated: ${warning}`);

  if (issues.length > 0) {
    console.error(`Catalog validation failed with ${issues.length} issue(s):`);
    for (const issue of issues) console.error(`- ${issue}`);
    process.exitCode = 1;
    return;
  }

  const originNote = origin.configured
    ? `${[...new Set(origins)].join(", ")} verified.`
    : "No git origin is configured; repository-coordinate matching was skipped.";
  console.log(`Validated ${manifestPaths.length} service manifest(s). ${originNote}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main();
}
