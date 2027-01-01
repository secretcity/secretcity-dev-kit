import type { BaselineProject, StaticRule } from "../baseline-check-types.ts";
import { parseDocument } from "yaml";
import { lineOfMatch, lineOfOffset } from "../jsonc-text.ts";
import {
  effectiveFrameSources,
  isExactAncestor,
  normaliseSource,
  readHeaderPolicies,
  type ParsedPolicy,
} from "./content-policy.ts";
import { frameRuleSeverity, readDockOrigin, type DockOriginSetting } from "./frame-setting.ts";
import { blankComments, finding } from "./rule-helpers.ts";
import { detectFetchHandler } from "./worker-fetch-handler.ts";

const BL504_COMMAND =
  /(wrangler\s+deploy|cf\s+(?:previews\s+)?deploy|alchemy\s+deploy|infra:deploy|infra:apply|infra:unlock|tofu\s+apply)/;

/**
 * Drops the shell comment lines of one string value: a line whose first non-blank character is `#`
 * and that is not inside an open quote. A line that starts with `#` inside a quoted string is part
 * of the command, so it stays; so does a comment at the end of a line (kept as text, which only
 * ever flags more).
 */
function withoutShellComments(value: string): string {
  let single = false;
  let double = false;
  const kept: string[] = [];
  for (const line of value.split("\n")) {
    if (!single && !double && /^[ \t]*#/.test(line)) continue;
    kept.push(line);
    for (let index = 0; index < line.length; index += 1) {
      const character = line[index];
      if (single) {
        if (character === "'") single = false;
      } else if (double) {
        if (character === "\\") index += 1;
        else if (character === '"') double = false;
      } else if (character === "\\") {
        index += 1;
      } else if (character === "'") {
        single = true;
      } else if (character === '"') {
        double = true;
      } else if (character === "#" && (index === 0 || /[ \t]/.test(line[index - 1] ?? ""))) {
        // A shell comment to the end of the line: an apostrophe in it opens no quote.
        break;
      }
    }
  }
  return kept.join("\n");
}

/** Every string in a parsed YAML value, keys included. */
function collectStrings(value: unknown, into: string[]): void {
  if (typeof value === "string") into.push(value);
  else if (Array.isArray(value)) for (const item of value) collectStrings(item, into);
  else if (value !== null && typeof value === "object")
    for (const [key, item] of Object.entries(value)) {
      into.push(key);
      collectStrings(item, into);
    }
}

/**
 * The text BL-504 looks for a deploy command in. The YAML parser drops the comments of the file
 * (a comment is not a step); what is left is every string of the document, with the shell comment
 * lines of each removed. A file that does not parse is searched whole, comments included, which
 * only ever flags more.
 */
function commandText(raw: string): string {
  try {
    const document = parseDocument(raw, { uniqueKeys: false });
    if (document.errors.length > 0) return raw;
    const strings: string[] = [];
    collectStrings(document.toJS(), strings);
    // A backslash at the end of a line continues the command: `wrangler \` then `deploy` is one.
    return strings
      .map(withoutShellComments)
      .join("\n")
      .replace(/\\\r?\n[ \t]*/g, " ");
  } catch {
    return raw;
  }
}

/** A line without its trailing YAML comment (whitespace, then `#`, outside quotes). */
function withoutTrailingComment(line: string): string {
  let single = false;
  let double = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (single) {
      if (character === "'") single = false;
    } else if (double) {
      if (character === "\\") index += 1;
      else if (character === '"') double = false;
    } else if (character === "'") single = true;
    else if (character === '"') double = true;
    else if (character === "#" && (index === 0 || /[ \t]/.test(line[index - 1] ?? "")))
      return line.slice(0, index);
  }
  return line;
}

/** The line of the step in the source: the first line that is not a comment and holds the command. */
function lineOfStep(raw: string, command: string): number | undefined {
  const lines = raw.split("\n");
  const pattern = new RegExp(command.replace(/\s+/g, "\\s+"));
  const first = command.split(/\s+/)[0] ?? command;
  const holds = (line: string, wanted: RegExp) => wanted.test(withoutTrailingComment(line));
  // The step's own line, not a comment and not another step's trailing comment.
  const real = lines.findIndex((line) => !/^[ \t]*#/.test(line) && holds(line, pattern));
  if (real >= 0) return real + 1;
  // A command continued over a backslash: the line that starts it ends in a backslash, and the lines
  // it continues over, joined, hold the whole command. An earlier line that only has the first
  // word (`wrangler --version`) is never the step.
  const firstWord = new RegExp(first.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^[ \t]*#/.test(line) || !firstWord.test(line)) continue;
    let joined = "";
    let cursor = index;
    while (cursor < lines.length && /\\\s*$/.test(lines[cursor] ?? "")) {
      joined += `${(lines[cursor] ?? "").replace(/\\\s*$/, " ")}`;
      cursor += 1;
    }
    if (cursor > index) {
      joined += lines[cursor] ?? "";
      if (pattern.test(joined)) return index + 1;
    }
  }
  const any = lines.findIndex((line) => pattern.test(line));
  return any >= 0 ? any + 1 : undefined;
}

/** The Access team domain every app trusts. */
/** The only shape a Zero Trust team domain takes (BL-502). */
export const ACCESS_TEAM_DOMAIN_PATTERN =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;

const INFRA_SCRIPTS = ["infra:plan", "infra:apply"];
const REQUIRED_SCRIPTS = ["build", "test", "typecheck", ...INFRA_SCRIPTS];

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Scripts from the app's own package.json laid over the config root's. */
export function readPackageScripts(project: BaselineProject): Record<string, string> {
  const scripts: Record<string, string> = {};
  for (const directory of [project.configRoot, project.appDir]) {
    const text = project.readFile(project.relativePath(`${directory}/package.json`));
    if (text === undefined) continue;
    try {
      const parsed = recordOf(JSON.parse(text));
      const own = recordOf(parsed?.scripts) ?? {};
      for (const [name, command] of Object.entries(own)) {
        if (typeof command === "string") scripts[name] = command;
      }
    } catch {
      // An unreadable package.json is reported by the missing scripts.
    }
  }
  return scripts;
}

/** BL-501: every request handler authenticates with authenticateAccessRequest. */
const authenticatesWithAccess: StaticRule = {
  id: "BL-501",
  title:
    "Every request handler authenticates with authenticateAccessRequest from @secretcity/app-worker",
  check(project) {
    if (detectFetchHandler(project) === "absent") {
      return [
        finding(
          "BL-501",
          "info",
          project.workerConfig.path,
          "Skipped: the Worker's main module exports no fetch handler (queue, workflow or cron only), so it serves no requests to authenticate.",
          "Add a fetch handler and call authenticateAccessRequest in it if the Worker ever serves HTTP.",
        ),
      ];
    }
    const found = [];
    const callers = project.workerFiles.filter((file) =>
      /\bauthenticateAccessRequest\s*\(/.test(blankComments(file.text)),
    );
    const fix =
      'Import `authenticateAccessRequest` from "@secretcity/app-worker/access" and call it before any other handling; return its failure unchanged.';
    if (callers.length === 0) {
      found.push(
        finding(
          "BL-501",
          "error",
          project.workerConfig.path,
          "No Worker code calls authenticateAccessRequest.",
          fix,
        ),
      );
    }
    for (const caller of callers) {
      if (!/from\s+["']@secretcity\/app-worker(?:\/access)?["']/.test(caller.text)) {
        found.push(
          finding(
            "BL-501",
            "error",
            caller.path,
            "authenticateAccessRequest is not the one from @secretcity/app-worker.",
            fix,
          ),
        );
      }
    }
    for (const file of project.workerFiles) {
      for (const match of blankComments(file.text).matchAll(
        /\b(jwtVerify|createRemoteJWKSet)\s*\(/g,
      )) {
        found.push(
          finding(
            "BL-501",
            "error",
            file.path,
            `Verifies Access tokens itself with ${match[1]}.`,
            "Delete the local verification and use authenticateAccessRequest from @secretcity/app-worker.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
      for (const match of blankComments(file.text).matchAll(/allowLocalIdentity\s*:\s*true/g)) {
        found.push(
          finding(
            "BL-501",
            "error",
            file.path,
            "allowLocalIdentity is hard-coded to true.",
            "Pass `import.meta.env.DEV` so production fails closed.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }
    return found;
  },
};

/**
 * BL-502: ACCESS_TEAM_DOMAIN is the team in `service.yaml` `access.teamDomain`, in production and
 * in a configured Preview, and has the shape `https://<team>.cloudflareaccess.com`. An empty domain
 * disables sign-in in either template and is a warning, so a fresh copy of the kit passes `ready`.
 */
const accessTeamDomain: StaticRule = {
  id: "BL-502",
  title:
    "ACCESS_TEAM_DOMAIN is service.yaml access.teamDomain (https://<team>.cloudflareaccess.com)",
  check(project) {
    // A stack that could not be evaluated is BL-701's finding; this one would only follow from it.
    if (project.workerConfig.loadError !== undefined) return [];
    const found = [];
    const text = project.workerConfig.text ?? "";
    const access = recordOf(recordOf(project.serviceYaml.data)?.access);
    const declared = typeof access?.teamDomain === "string" ? access.teamDomain.trim() : "";
    const scopes: [string, Record<string, unknown> | undefined][] = [
      ["vars", recordOf(project.workerConfig.data?.vars)],
      ["previews.vars", recordOf(recordOf(project.workerConfig.data?.previews)?.vars)],
    ];
    for (const [scope, vars] of scopes) {
      if (scope === "previews.vars" && vars === undefined) continue;
      const value = vars?.ACCESS_TEAM_DOMAIN;
      const line = lineOfMatch(text, /ACCESS_TEAM_DOMAIN/);
      // The offline Preview has no CI sign-in values. Its empty audience and team close
      // sign-in independently of production. BL-706 also checks the Preview audience.
      if (
        scope === "previews.vars" &&
        declared !== "" &&
        vars?.APP_ENV === "preview" &&
        vars.ACCESS_AUD === "" &&
        value === ""
      )
        continue;
      if (typeof value !== "string" || value !== declared) {
        found.push(
          finding(
            "BL-502",
            "error",
            project.workerConfig.path,
            `${scope}.ACCESS_TEAM_DOMAIN is ${JSON.stringify(value ?? null)}, not service.yaml access.teamDomain ${JSON.stringify(declared)}.`,
            "Bind it from service.yaml: `ACCESS_TEAM_DOMAIN: signIn.teamDomain` with readSignInSettings from @secretcity/app-worker/sign-in-settings.",
            line,
          ),
        );
      } else if (value === "") {
        found.push(
          finding(
            "BL-502",
            "warn",
            project.workerConfig.path,
            `${scope}.ACCESS_TEAM_DOMAIN is empty. The ${project.kind} template refuses API requests with ${project.kind === "service" ? 401 : 503} until sign-in is set up.`,
            "Set service.yaml access.teamDomain to https://<team>.cloudflareaccess.com (commit it through a pull request; vp run infra:plan then reads it).",
            line,
          ),
        );
      } else if (!ACCESS_TEAM_DOMAIN_PATTERN.test(value)) {
        found.push(
          finding(
            "BL-502",
            "error",
            project.workerConfig.path,
            `${scope}.ACCESS_TEAM_DOMAIN is ${JSON.stringify(value)}, which is not a Zero Trust team domain.`,
            "Use https://<team>.cloudflareaccess.com.",
            line,
          ),
        );
      }
    }
    return found;
  },
};

/** BL-503: observability is on and the compatibility date is recent. */
const observabilityAndDate: StaticRule = {
  id: "BL-503",
  title: "observability.enabled is true; compatibility_date is within 12 months",
  check(project) {
    // A stack that could not be evaluated is BL-701's finding; this one would only follow from it.
    if (project.workerConfig.loadError !== undefined) return [];
    const found = [];
    const data = project.workerConfig.data;
    const text = project.workerConfig.text ?? "";
    if (recordOf(data?.observability)?.enabled !== true) {
      found.push(
        finding(
          "BL-503",
          "error",
          project.workerConfig.path,
          "observability.enabled is not true.",
          'Set `"observability": { "enabled": true, "traces": { "enabled": true } }`.',
          lineOfMatch(text, /observability/),
        ),
      );
    }
    const date = data?.compatibility_date;
    const parsed = typeof date === "string" ? new Date(`${date}T00:00:00Z`) : undefined;
    if (!parsed || Number.isNaN(parsed.getTime())) {
      found.push(
        finding(
          "BL-503",
          "error",
          project.workerConfig.path,
          "compatibility_date is missing or not a date.",
          "Set compatibility_date to a YYYY-MM-DD date within the last 12 months.",
          lineOfMatch(text, /compatibility_date|compatibilityDate/),
        ),
      );
    } else {
      const oldest = new Date(project.now);
      oldest.setUTCFullYear(oldest.getUTCFullYear() - 1);
      if (parsed < oldest) {
        found.push(
          finding(
            "BL-503",
            "error",
            project.workerConfig.path,
            `compatibility_date ${String(date)} is more than 12 months old.`,
            "Bump compatibility_date, review the compatibility changes and run the tests.",
            lineOfMatch(text, /compatibility_date|compatibilityDate/),
          ),
        );
      }
    }
    return found;
  },
};

/** BL-504: the standard scripts exist and deploys stay operator actions. */
const standardScripts: StaticRule = {
  id: "BL-504",
  title:
    "Scripts dev (web), build, test, typecheck, infra:plan and infra:apply exist; deploys are operator actions",
  check(project) {
    const scripts = readPackageScripts(project);
    const wanted = project.kind === "web" ? ["dev", ...REQUIRED_SCRIPTS] : REQUIRED_SCRIPTS;
    const file = project.relativePath(`${project.configRoot}/package.json`);
    const found = [];
    for (const name of wanted) {
      if (scripts[name] !== undefined) continue;
      found.push(
        finding(
          "BL-504",
          "error",
          file,
          `Script "${name}" is missing.`,
          `Add a "${name}" script to package.json (see the kit's package.json).`,
        ),
      );
    }
    // CI on either code host (service.yaml `forge`): GitHub workflows and the GitLab pipeline.
    const ciFiles = [
      ...project
        .listDirectory(project.relativePath(`${project.configRoot}/.github/workflows`))
        .map((workflow) =>
          project.relativePath(`${project.configRoot}/.github/workflows/${workflow}`),
        ),
      project.relativePath(`${project.configRoot}/.gitlab-ci.yml`),
    ];
    for (const path of ciFiles) {
      const raw = project.readFile(path) ?? "";
      const match = BL504_COMMAND.exec(commandText(raw));
      if (match) {
        found.push(
          finding(
            "BL-504",
            "error",
            path,
            `A workflow runs "${match[1]?.replace(/\s+/g, " ")}".`,
            "Deploys are operator actions: remove the step; a person runs `vp run infra:apply <code>`.",
            lineOfStep(raw, match[1] ?? ""),
          ),
        );
      }
    }
    return found;
  },
};

function findHeadersFile(project: BaselineProject): { path: string; text: string } | undefined {
  const assets = recordOf(project.workerConfig.data?.assets);
  const directories = [`${project.appDir}/public`, `${project.configRoot}/public`];
  if (typeof assets?.directory === "string")
    directories.push(`${project.configRoot}/${assets.directory}`);
  for (const directory of directories) {
    const path = project.relativePath(`${directory}/_headers`);
    const text = project.readFile(path);
    if (text !== undefined) return { path, text };
  }
  return undefined;
}

const FRAME_FIX =
  "Set `frame-src` from service.yaml `frame.assistant.origin` and nothing else: in the kit `vp run frame:generate` does it; in a monorepo app edit public/_headers by hand, adding `frame-src <origin>` after `connect-src` (or removing every frame-src and child-src when the setting is empty).";

/**
 * BL-505, what one policy lets the app frame. The baseline policy has no `frame-src`, so
 * `default-src 'self'` blocks every frame from another origin. When service.yaml
 * `frame.assistant.origin` names the assistant's origin the policy gains `frame-src` for exactly that origin
 * and nothing wider; while the setting is empty the policy frames no other origin. `'self'` is not
 * wider: an app may frame its own pages. The policy is read as a browser reads it
 * (`content-policy.ts`), so an upper-case directive, an earlier duplicate, or a `child-src` or
 * `default-src` that frames fall back to cannot widen it unseen. A wider policy is an error at
 * every baseline claim: before the frame no app had a frame source, so nothing needs a grace
 * period.
 */
function frameSourceFindings(
  setting: DockOriginSetting,
  headersPath: string,
  policy: ParsedPolicy,
  line: number,
  path: string,
) {
  const where = path === "/*" ? "CSP" : `CSP for ${path}`;
  const effective = effectiveFrameSources(policy);
  if (effective === undefined) {
    return [
      finding(
        "BL-505",
        "error",
        headersPath,
        `${where} has no frame-src, child-src or default-src, so it frames any origin.`,
        FRAME_FIX,
        line,
      ),
    ];
  }
  const allowed = new Set(["'self'", "'none'"]);
  if (setting.origin !== undefined) allowed.add(normaliseSource(setting.origin));
  const wider = effective.sources.filter((source) => !allowed.has(normaliseSource(source)));
  if (wider.length === 0) return [];
  const written = effective.sources.join(" ");
  const fallback =
    effective.directive === "frame-src"
      ? ""
      : ` and there is no frame-src, so frames fall back to it`;
  // A setting that is not one origin is BL-304's finding; the policy is still held to no origin.
  const expected =
    setting.origin === undefined
      ? setting.declared === ""
        ? `but service.yaml ${setting.key} is empty`
        : `but service.yaml ${setting.key} is not one origin`
      : `expected exactly "${setting.origin}"`;
  const joiner = setting.origin === undefined ? " " : ", ";
  return [
    finding(
      "BL-505",
      "error",
      headersPath,
      `${where} ${effective.directive} is "${written}"${fallback}${joiner}${expected}.`,
      FRAME_FIX,
      line,
    ),
  ];
}

/**
 * BL-505, who may frame the app. `frame-ancestors` has no fallback: without it any site can put
 * the app in a frame and draw over it. The baseline is `frame-ancestors 'none'`; a page the app
 * frames itself may name `'self'` or exact https origins.
 */
function frameAncestorFindings(
  headersPath: string,
  policy: ParsedPolicy,
  line: number,
  path: string,
) {
  const where = path === "/*" ? "CSP" : `CSP for ${path}`;
  const fix =
    "Add `frame-ancestors 'none'` to the policy, as the kit's public/_headers has. A page the app itself frames may say `frame-ancestors 'self'`.";
  const ancestors = policy.directives.get("frame-ancestors");
  if (ancestors === undefined) {
    return [
      finding(
        "BL-505",
        "error",
        headersPath,
        `${where} has no frame-ancestors, so any site can frame the app.`,
        fix,
        line,
      ),
    ];
  }
  if (ancestors.length > 0 && ancestors.every(isExactAncestor)) return [];
  return [
    finding(
      "BL-505",
      "error",
      headersPath,
      `${where} frame-ancestors is "${ancestors.join(" ")}", expected 'none', 'self' or exact https origins.`,
      fix,
      line,
    ),
  ];
}

/** BL-505: web apps serve _headers with the baseline CSP. */
const baselineCsp: StaticRule = {
  id: "BL-505",
  title:
    "Web apps serve _headers with the baseline CSP (same-origin scripts, styles, fonts, images; frame-ancestors; frames from exactly the dock origin, when one is configured, and no other)",
  check(project) {
    if (project.kind !== "web") return [];
    const headers = findHeadersFile(project);
    const fix =
      "Copy public/_headers from the kit: a Content-Security-Policy limited to 'self' for scripts, styles, fonts and images.";
    if (!headers) {
      return [
        finding(
          "BL-505",
          "error",
          project.relativePath(`${project.appDir}/public/_headers`),
          "No _headers file with a Content-Security-Policy.",
          fix,
        ),
      ];
    }
    const rules = readHeaderPolicies(headers.text);
    const first = rules.flatMap((rule) => rule.policies)[0];
    if (first === undefined)
      return [
        finding("BL-505", "error", headers.path, "_headers has no Content-Security-Policy.", fix),
      ];
    const found = [];
    const line = first.line;
    for (const directive of ["script-src", "style-src", "font-src"]) {
      const sources = first.policy.directives.get(directive)?.join(" ");
      if (sources === undefined) {
        found.push(finding("BL-505", "error", headers.path, `CSP has no ${directive}.`, fix, line));
      } else if (sources !== "'self'") {
        found.push(
          finding(
            "BL-505",
            "error",
            headers.path,
            `CSP ${directive} is "${sources}", expected 'self' only.`,
            "Remove third-party origins and 'unsafe-*' keywords; bundle assets from the app itself.",
            line,
          ),
        );
      }
    }
    const imageSources = first.policy.directives.get("img-src")?.join(" ");
    if (imageSources === undefined || /https?:|\*|unsafe-/i.test(imageSources)) {
      found.push(
        finding(
          "BL-505",
          "error",
          headers.path,
          `CSP img-src is ${imageSources === undefined ? "missing" : `"${imageSources}"`}; expected 'self' (and data:).`,
          fix,
          line,
        ),
      );
    }

    // Frames: every policy in the file is held to the one setting, whatever path it is for.
    const setting = readDockOrigin(project);
    for (const rule of rules) {
      if (rule.detachedAt !== undefined && rule.policies.length === 0) {
        found.push(
          finding(
            "BL-505",
            "error",
            headers.path,
            `The rule for ${rule.path} removes the Content-Security-Policy and sets none.`,
            "Delete the `! Content-Security-Policy` line, or follow it with a policy for those paths that keeps the baseline's limits.",
            rule.detachedAt,
          ),
        );
      }
      for (const { policy, line: policyLine } of rule.policies) {
        found.push(...frameSourceFindings(setting, headers.path, policy, policyLine, rule.path));
        found.push(...frameAncestorFindings(headers.path, policy, policyLine, rule.path));
      }
    }
    // With a dock origin, the site-wide policy must name it, or the dock is blocked. This one is a
    // migration step, so it is an error for apps that claim 0.8.0 and a warning below.
    if (setting.origin !== undefined) {
      const origin = normaliseSource(setting.origin);
      const framesDock = (policy: ParsedPolicy) =>
        (policy.directives.get("frame-src") ?? []).some(
          (source) => normaliseSource(source) === origin,
        );
      const siteWide = rules.filter((rule) => rule.path === "/*").flatMap((rule) => rule.policies);
      const required = siteWide.length > 0 ? siteWide : [first];
      for (const { policy, line: policyLine } of required) {
        if (framesDock(policy)) continue;
        found.push(
          finding(
            "BL-505",
            frameRuleSeverity(project),
            headers.path,
            `CSP has no frame-src for the dock origin "${setting.origin}".`,
            FRAME_FIX,
            policyLine,
          ),
        );
      }
    }
    return found;
  },
};

/** The Worker convention rules, BL-501 to BL-505. */
export const workerRules: readonly StaticRule[] = [
  authenticatesWithAccess,
  accessTeamDomain,
  observabilityAndDate,
  standardScripts,
  baselineCsp,
];
