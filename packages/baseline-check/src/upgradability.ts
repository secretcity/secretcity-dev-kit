// What an app made from the kit owns, and how the kit's tools read the files that say so. One module,
// so the checker (tooling/kit/check-upstream.mjs), `kit:init`, `kit:detach` and baseline rule BL-801
// cannot disagree. The design is docs/design/stay-upgradable.md; its section 1 is frozen.
//
// Plain TypeScript with erasable syntax: Node runs it directly. It reads nothing outside this
// package, so baseline-check stays portable (`vp run baseline:portable`).
import { parse as parseYaml } from "yaml";

export const RULE_BEGIN = "<!-- kit-rule:stay-upgradable:begin -->" as const;
export const RULE_END = "<!-- kit-rule:stay-upgradable:end -->" as const;
export const RULE_DETACHED = "<!-- kit-rule:stay-upgradable:detached -->" as const;

/** What an app owns by default. `kit:init` writes it to `kit-app.json`. */
export const DEFAULT_PATHS: readonly string[] = [
  "AGENTS.app.md",
  "README.md",
  ".env.example",
  ".dev.vars.example",
  "docs/app/",
  "apps/web/src/routes/",
  "apps/web/src/app/",
  "apps/web/worker/app/",
  "infra/app.ts",
  "apps/web/public/app/",
  "apps/web/tests/",
  "migrations/",
];

/** Kit files where an app may set keys. `.+` at the end of a key means "may add entries to this map". */
export const DEFAULT_VALUES: Readonly<Record<string, readonly string[]>> = {
  "service.yaml": [
    "id",
    "app",
    "repository",
    "forge",
    "lifecycle",
    "brand",
    "access",
    "alchemy",
    "cloudflare.accountId",
    "cloudflare.domain",
    "frame",
    "doppler",
    "migrations",
    "addons",
  ],
  "package.json": ["name", "version"],
  "apps/web/package.json": ["dependencies.+", "devDependencies.+"],
  "pnpm-workspace.yaml": ["catalog.+"],
};

/** The most an app may list under `values`: the same object as the default. */
export const KIT_VALUES: Readonly<Record<string, readonly string[]>> = DEFAULT_VALUES;

/** An entry in `paths` must equal one of these, or lie inside one (a folder ends in `/`). */
export const CLAIMABLE: readonly string[] = [
  "AGENTS.app.md",
  "README.md",
  "LICENSE",
  ".env.example",
  ".dev.vars.example",
  "docs/app/",
  "apps/web/src/routes/",
  "apps/web/src/app/",
  "apps/web/worker/app/",
  "infra/app.ts",
  "apps/web/public/app/",
  "apps/web/tests/",
  "migrations/",
  "apps/<name>/",
  "packages/ui/themes/<name>/",
];

/** Always the kit's, even inside an owned folder (the snapshot adds its migrations and theme folders). */
export const RESERVED_FILES: readonly string[] = [
  "apps/web/src/routes/__root.tsx",
  "apps/web/src/routes/profile.tsx",
];
/**
 * The kit's routes are the files `__root.`, `profile.` and `admin.` (any extension, so a `.lazy.tsx`
 * companion is the kit's too) and the folders `profile/` and `admin/`.
 */
export const RESERVED_PREFIXES: readonly string[] = [
  "apps/web/src/routes/__root.",
  "apps/web/src/routes/profile.",
  "apps/web/src/routes/profile/",
  "apps/web/src/routes/admin.",
  "apps/web/src/routes/admin/",
  "migrations/9",
];

/** What an overlay may own besides what an app may: the two notes an overlay adds at its root. */
export const OVERLAY_CLAIMABLE: readonly string[] = ["AGENTS.overlay.md", "CHANGELOG.overlay.md"];

/** The only kind of kit release an overlay may build on: a plain tag, never `HEAD` or a branch. */
export const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;

/** Files that are never an owned path of an app or an overlay, whatever else is true of them. */
const NEVER_OWNED: readonly string[] = [
  "kit-app.json",
  "kit-overlay.json",
  "tooling/kit/kit-files.json",
];

/** Files that are the app's whatever `paths` says. */
export const BUILT_IN_OWNED: readonly string[] = ["kit-app.json", ".copier-answers.yml"];

/**
 * Names of agents and models. A name that, once folded (NFKC, case, accents, lookalike letters),
 * *is* one of these, optionally followed by a version, digits or a word such as `code` or `ai`, is not
 * a person: `Claude`, `ClaudeCode`, `GPT4o`, `Gemini 2.5`. A name that merely starts with one (`Claude
 * Monet`, `Claudette Smith`) is a person. A speed bump, not a control: the named record, which every
 * run of the check prints, is the control.
 */
export const AGENT_NAMES: readonly string[] = [
  "claude",
  "gpt",
  "chatgpt",
  "gemini",
  "codex",
  "copilot",
  "llama",
  "mistral",
  "deepseek",
  "qwen",
  "grok",
  "anthropic",
  "openai",
  "assistant",
  "agent",
  "bot",
  "llm",
  "cursor",
  "devin",
];

/** What may follow an agent's name in a name that is still the agent's. */
const AGENT_SUFFIX =
  "(?:v?\\d+[a-z]?|code|ai|assistant|bot|agent|pro|flash|mini|turbo|sonnet|opus|haiku)*";

const AGENT_NAME = new RegExp(`^(?:the|an?)?(?:${AGENT_NAMES.join("|")})${AGENT_SUFFIX}$`);

/** Letters that look like Latin ones, folded to them (Cyrillic, Greek, small capitals, Latin variants, Armenian, Cherokee, Lisu). */
const LOOKALIKES: Readonly<Record<string, string>> = Object.fromEntries(
  [
    "а:a в:b с:c ԁ:d е:e һ:h н:h і:i ј:j к:k м:m о:o р:p ѕ:s т:t у:y х:x ѵ:v ӏ:l",
    "α:a β:b γ:y ε:e η:n ι:i κ:k ν:v ο:o ρ:p τ:t υ:u χ:x ϲ:c Ϲ:c ϳ:j ϸ:p",
    "ɑ:a ɡ:g ɩ:i ɪ:i ł:l ø:o đ:d ħ:h ı:i ȷ:j ꞓ:c ɕ:c ʋ:v ꜱ:s",
    "ᴀ:a ʙ:b ᴄ:c ᴅ:d ᴇ:e ꜰ:f ɢ:g ʜ:h ᴊ:j ᴋ:k ʟ:l ᴍ:m ɴ:n ᴏ:o ᴘ:p ʀ:r ᴛ:t ᴜ:u ᴠ:v ᴡ:w ʏ:y ᴢ:z",
    "օ:o ս:u ո:n ց:g ԛ:q ԝ:w",
    "Ꮯ:c Ꭰ:d Ꭼ:e Ꮐ:g Ꮋ:h Ꮖ:i Ꭻ:j Ꮶ:k Ꮮ:l Ꮇ:m Ꮲ:p Ꮪ:s Ꭲ:t Ꮩ:v Ꮃ:w Ꮓ:z Ꭺ:a Ᏼ:b",
    "ꓚ:c ꓓ:d ꓰ:e ꓖ:g ꓧ:h ꓲ:i ꓙ:j ꓗ:k ꓡ:l ꓟ:m ꓠ:n ꓳ:o ꓑ:p ꓢ:s ꓔ:t ꓴ:u ꓦ:v ꓪ:w ꓫ:x ꓬ:y ꓜ:z ꓮ:a ꓐ:b",
  ]
    .flatMap((line) => line.split(" "))
    .map((pair) => [...pair].filter((_, at) => at !== 1) as [string, string]),
);

/** Digits that stand in for letters (`C1aude`, `Cl4ude`). */
const LEET: Readonly<Record<string, string>> = {
  "0": "o",
  "1": "l",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b",
};

/** A name as it reads to a person: NFKC, accents dropped, lookalike letters made Latin, lower case. */
function foldName(value: string): string {
  let folded = "";
  // Before NFKC, which turns a lunate sigma into a final sigma and so hides it.
  const early = [...value].map((character) => LOOKALIKES[character] ?? character).join("");
  for (const character of early.normalize("NFKC")) {
    for (const part of character.normalize("NFD").replace(/\p{M}/gu, "")) {
      folded += LOOKALIKES[part] ?? LOOKALIKES[part.toLowerCase()] ?? part.toLowerCase();
    }
  }
  return folded;
}

/** True when `value` is the name of an agent or a model (see `AGENT_NAMES`), not merely like one. */
export function isAgentName(value: string): boolean {
  const flat = foldName(value).replace(/[^\p{L}\p{N}]/gu, "");
  const leet = flat.replace(/[01345678]/g, (digit) => LEET[digit] ?? digit);
  return AGENT_NAME.test(flat) || AGENT_NAME.test(leet);
}

export type Upstream = "tracked" | "standalone";

export interface KitApp {
  schemaVersion: 1;
  upstream: Upstream;
  kit: { repository: string; tag: string };
  paths: string[];
  values: Record<string, string[]>;
  detached?: { on: string; record: string };
  /** A tracked app whose person removed the rule block: the dated record that says so. */
  ruleRemoved?: { on: string; record: string };
}

export type KitMode = "conflict" | "overlay" | "app" | "kit" | "app-missing-manifest" | "none";

/** What a folder says about whose repository it is. Deleting the manifest cannot change any of it. */
export interface KitEvidence {
  /** `repository` in the folder's `service.yaml`, as `owner/name`. */
  serviceRepository?: string | undefined;
  /** `kit.repository` in the committed snapshot, an https Git address. */
  snapshotRepository?: string | undefined;
  /** `GITHUB_REPOSITORY` when the check runs in GitHub Actions. */
  githubRepository?: string | undefined;
  /** `repository` in `kit-overlay.json`: the overlay's own repository, as `owner/name`. */
  overlayRepository?: string | undefined;
}

/** `owner/name` from an https Git address or from `owner/name` itself, lower case; else `undefined`. */
export function repositoryCoordinate(address: string | undefined): string | undefined {
  if (typeof address !== "string") return undefined;
  const text = address.trim();
  const match = /^(?:https:\/\/[A-Za-z0-9.-]+\/)?([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+)\/?$/.exec(
    text,
  );
  return match?.[1]?.replace(/\.git$/, "").toLowerCase();
}

/**
 * True only when this folder is the repository its own snapshot describes: `service.yaml`'s
 * repository equals the snapshot's `kit.repository`, and, when `GITHUB_REPOSITORY` is set, equals
 * that too. An app made from the kit has its own repository, so it never passes; a copy that only
 * deleted `kit-app.json` is still an app.
 */
export function isKitRepository(evidence: KitEvidence | undefined): boolean {
  const service = repositoryCoordinate(evidence?.serviceRepository);
  const snapshot = repositoryCoordinate(evidence?.snapshotRepository);
  if (service === undefined || snapshot === undefined || service !== snapshot) return false;
  const host = evidence?.githubRepository;
  if (host !== undefined && host !== "" && repositoryCoordinate(host) !== service) return false;
  return true;
}

/**
 * True only when this folder is an overlay of the kit in its own repository: `service.yaml`'s
 * repository (the upstream kit's, which an overlay keeps) equals the snapshot's `kit.repository`;
 * `kit-overlay.json` declares its own `repository`; and, when `GITHUB_REPOSITORY` is set, it equals
 * that declared repository. An overlay can claim nothing an app cannot (same path limits, release
 * tags only), so a forged `kit-overlay.json` gains nothing from this evidence.
 */
export function isOverlayRepository(evidence: KitEvidence | undefined): boolean {
  const service = repositoryCoordinate(evidence?.serviceRepository);
  const snapshot = repositoryCoordinate(evidence?.snapshotRepository);
  const own = repositoryCoordinate(evidence?.overlayRepository);
  if (service === undefined || snapshot === undefined || own === undefined) return false;
  if (service !== snapshot) return false;
  const host = evidence?.githubRepository;
  return host === undefined || host === "" || repositoryCoordinate(host) === own;
}

/**
 * Which kind of repository this is, from the files at its root. First match wins. The kit and an
 * overlay of it need the evidence of `isKitRepository`; without it the folder is an app that has
 * lost its manifest. Without evidence at all, fail closed the same way.
 */
export function detectKitMode(exists: (path: string) => boolean, evidence?: KitEvidence): KitMode {
  if (exists("kit-overlay.json") && exists("kit-app.json")) return "conflict";
  if (exists("kit-overlay.json")) {
    return isOverlayRepository(evidence) ? "overlay" : "app-missing-manifest";
  }
  if (exists("kit-app.json")) return "app";
  if (exists("copier.yml") && !exists(".copier-answers.yml")) {
    return isKitRepository(evidence) ? "kit" : "app-missing-manifest";
  }
  if (exists(".copier-answers.yml") || exists("tooling/kit/kit-files.json")) {
    return "app-missing-manifest";
  }
  return "none";
}

const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_PATHS = 200;
const MAX_ENTRY_LENGTH = 200;
const PATH_GRAMMAR = /^[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*\/?$/;
const TAG_SHAPE = /^v\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/;
const KEY_SEGMENT = /^[A-Za-z][A-Za-z0-9_-]*$/;
const RECORD_PATH = /^decisions\/\d{4}-detach-from-kit\.md$/;
const REMOVAL_RECORD_PATH = /^docs\/app\/decisions\/\d{4}-remove-upgrade-rule\.md$/;

/** Shows a value in a message with every non-ASCII or non-printing character as `U+XXXX`. */
export function show(value: string): string {
  let shown = "";
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    shown +=
      code < 0x20 || code > 0x7e
        ? `U+${code.toString(16).toUpperCase().padStart(4, "0")}`
        : character;
  }
  return `"${shown.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/** True when `path` is the entry, or inside the entry when the entry is a folder (ends in `/`). */
export function coveredBy(path: string, entry: string): boolean {
  return entry.endsWith("/") ? path.startsWith(entry) : path === entry;
}

/** The theme folder names the kit's file list holds (`packages/ui/themes/<name>/...`). */
export function themeFolders(kitFiles: readonly string[] | undefined): string[] {
  const found = new Set<string>();
  for (const file of kitFiles ?? []) {
    const match = /^packages\/ui\/themes\/([^/]+)\//.exec(file);
    if (match?.[1]) found.add(match[1]);
  }
  return [...found];
}

/**
 * The reserved entry that makes `path` the kit's, or `undefined`. `path` may be a file or an entry
 * of `paths`; `kitFiles` are the snapshot's paths (without them the migrations and theme folders
 * the kit ships are not known).
 */
export function reservedEntry(path: string, kitFiles?: readonly string[]): string | undefined {
  for (const file of RESERVED_FILES) if (path === file) return file;
  for (const prefix of RESERVED_PREFIXES) if (path.startsWith(prefix)) return prefix;
  for (const file of kitFiles ?? []) {
    if (file.startsWith("migrations/") && (path === file || path.startsWith(`${file}/`))) {
      return file;
    }
  }
  for (const name of themeFolders(kitFiles)) {
    if (path.startsWith(`packages/ui/themes/${name}/`)) return `packages/ui/themes/${name}/`;
  }
  return undefined;
}

function claimable(entry: string, kitFiles?: readonly string[]): boolean {
  for (const area of CLAIMABLE) {
    if (area.includes("<name>")) continue;
    if (area.endsWith("/") ? entry.startsWith(area) : entry === area) return true;
  }
  // A name that case-folds to one of the kit's is the kit's (a case-insensitive disk would merge them).
  const app = /^apps\/([^/]+)\//.exec(entry);
  if (app?.[1] && !["web", "reference"].includes(app[1].toLowerCase())) return true;
  const theme = /^packages\/ui\/themes\/([^/]+)\/$/.exec(entry);
  if (
    theme?.[1] &&
    !themeFolders(kitFiles).some((name) => name.toLowerCase() === theme[1]?.toLowerCase())
  ) {
    return true;
  }
  return false;
}

/** Why `entry` breaks the path grammar (empty list: it does not). Overlays use this alone. */
export function checkPathGrammar(entry: string): string[] {
  const named = show(entry);
  if (entry.length > MAX_ENTRY_LENGTH) {
    return [`path entry ${named.slice(0, 40)}... is longer than ${MAX_ENTRY_LENGTH} characters`];
  }
  if (entry === "") return ["a path entry is empty"];
  if (entry.startsWith("/") || entry.startsWith("~") || /^[A-Za-z]:/.test(entry)) {
    return [`path entry ${named} is absolute; paths are relative to the repository root`];
  }
  if (entry.includes("\\")) return [`path entry ${named} uses a backslash; separate with /`];
  if (!PATH_GRAMMAR.test(entry)) {
    return [
      `path entry ${named} uses a character outside letters, digits and . _ @ + - /, or an empty segment`,
    ];
  }
  const segments = entry.split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return [`path entry ${named} has a "." or ".." segment`];
  }
  return [];
}

/** Why `entry` is not a valid `paths` entry (empty list: it is valid). */
export function checkPathEntry(
  entry: string,
  kitFiles?: readonly string[],
  options: { overlay?: boolean } = {},
): string[] {
  const named = show(entry);
  const grammar = checkPathGrammar(entry);
  if (grammar.length > 0) return grammar;
  if (NEVER_OWNED.includes(entry) || NEVER_OWNED.some((file) => entry.toLowerCase() === file)) {
    return [`path entry ${named} is never owned: it says what is owned, or describes the kit`];
  }
  if (options.overlay && OVERLAY_CLAIMABLE.includes(entry)) return [];
  const reserved = reservedEntry(entry, kitFiles);
  if (reserved !== undefined) {
    return [`path entry ${named} is always the kit's (${reserved}), even inside an owned folder`];
  }
  if (!claimable(entry, kitFiles)) {
    return [`path entry ${named} is not a path an app may own; docs/upgrades.md lists them`];
  }
  return [];
}

// ----------------------------------------------------------------------------------------------
// Strict JSON: no comments, no trailing commas, no duplicate keys, no byte-order mark.

type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
type Parsed = { ok: true; value: JsonValue } | { ok: false; problem: string };

function parseStrictJson(text: string): Parsed {
  if (text.charCodeAt(0) === 0xfeff) {
    return { ok: false, problem: "it starts with a byte-order mark; save it as plain UTF-8" };
  }
  let index = 0;
  const fail = (what: string): never => {
    let line = 1;
    let column = 1;
    for (let at = 0; at < index && at < text.length; at += 1) {
      if (text[at] === "\n") {
        line += 1;
        column = 1;
      } else column += 1;
    }
    throw new StrictJsonError(`${what} at line ${line}, column ${column}`);
  };
  const space = () => {
    while (index < text.length && " \t\n\r".includes(text[index] ?? "")) index += 1;
  };
  const stringToken = (): string => {
    const match = /^"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/.exec(
      text.slice(index),
    );
    if (!match) return fail("a string is malformed (or not in double quotes)");
    index += match[0].length;
    return JSON.parse(match[0]) as string;
  };
  const value = (depth: number): JsonValue => {
    if (depth > 32) return fail("it is nested too deeply");
    space();
    const here = text[index];
    if (here === "{") {
      index += 1;
      const object: { [key: string]: JsonValue } = Object.create(null);
      space();
      if (text[index] === "}") {
        index += 1;
        return object;
      }
      while (true) {
        space();
        if (text[index] !== '"') return fail("an object key must be a string");
        const key = stringToken();
        if (Object.hasOwn(object, key)) return fail(`the key ${show(key)} is given twice`);
        space();
        if (text[index] !== ":") return fail("a colon is missing");
        index += 1;
        object[key] = value(depth + 1);
        space();
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        if (text[index] === "}") {
          index += 1;
          return object;
        }
        return fail("a comma or closing brace is missing");
      }
    }
    if (here === "[") {
      index += 1;
      const list: JsonValue[] = [];
      space();
      if (text[index] === "]") {
        index += 1;
        return list;
      }
      while (true) {
        list.push(value(depth + 1));
        space();
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        if (text[index] === "]") {
          index += 1;
          return list;
        }
        return fail("a comma or closing bracket is missing");
      }
    }
    if (here === '"') return stringToken();
    const literal = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(
      text.slice(index),
    );
    if (!literal)
      return fail(`unexpected character ${show(here ?? "")} (strict JSON has no comments)`);
    index += literal[0].length;
    return JSON.parse(literal[0]) as JsonValue;
  };
  try {
    const parsed = value(0);
    space();
    if (index < text.length) fail("there is text after the end of the object");
    return { ok: true, value: parsed };
  } catch (error) {
    if (error instanceof StrictJsonError) return { ok: false, problem: error.message };
    throw error;
  }
}

class StrictJsonError extends Error {}

const isObject = (value: unknown): value is { [key: string]: unknown } =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function unknownKeys(
  object: { [key: string]: unknown },
  allowed: readonly string[],
  where: string,
) {
  return Object.keys(object)
    .filter((key) => !allowed.includes(key))
    .map(
      (key) =>
        `${where}has a key the kit does not know, ${show(key)} (a later field needs a later schemaVersion)`,
    );
}

function checkRepository(value: unknown): string[] {
  if (typeof value !== "string" || value === "") {
    return ["kit.repository must be the kit's Git repository as an https:// URL"];
  }
  if (/[\s\u0000-\u001f\u007f]/u.test(value)) return ["kit.repository contains whitespace"];
  const match = /^https:\/\/([^/?#]*)(\/[^?#]*)?([?#].*)?$/.exec(value);
  if (!match) return ["kit.repository must start with https://"];
  const [, authority = "", path = "", rest = ""] = match;
  if (authority.includes("@")) {
    return ["kit.repository carries a user name or password: remove it"];
  }
  if (rest !== "") return ["kit.repository must have no query and no fragment"];
  if (!/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(authority)) {
    return ["kit.repository has no valid host"];
  }
  if (!/^\/[A-Za-z0-9._~/-]+$/.test(path) || path.includes("//")) {
    return ["kit.repository must name a repository path, such as /owner/name.git"];
  }
  return [];
}

/** No decision record is older than the kit's first release that has records. */
const EARLIEST_RECORD_DATE = "2024-01-01";

/** Tomorrow's date (UTC) as YYYY-MM-DD: the latest a record may be dated, so any time zone fits. */
function dayAfter(now: Date): string {
  return new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function isCalendarDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export interface KitAppContext {
  /** Every path the kit's snapshot holds: makes the kit's migrations and theme folders reserved. */
  kitFiles?: readonly string[];
  /** True when the repository-relative path is a symbolic link. */
  isLink?: (path: string) => boolean;
}

/** Validates `kit-app.json` text. Problems never echo a value that failed because it may hold a credential. */
export function parseKitApp(
  text: string,
  context: KitAppContext = {},
): { ok: true; value: KitApp } | { ok: false; problems: string[] } {
  if (Buffer.byteLength(text, "utf8") > MAX_MANIFEST_BYTES) {
    return { ok: false, problems: ["it is larger than 64 KiB"] };
  }
  const parsed = parseStrictJson(text);
  if (!parsed.ok) return { ok: false, problems: [parsed.problem] };
  const root = parsed.value;
  if (!isObject(root)) return { ok: false, problems: ["it must be a JSON object"] };

  const problems: string[] = [];
  problems.push(
    ...unknownKeys(
      root,
      ["schemaVersion", "upstream", "kit", "paths", "values", "detached", "ruleRemoved"],
      "",
    ),
  );
  if (root.schemaVersion !== 1) {
    problems.push("schemaVersion must be exactly 1 (this checker does not know any other number)");
  }
  const upstream = root.upstream;
  if (upstream !== "tracked" && upstream !== "standalone") {
    problems.push('upstream must be exactly "tracked" or "standalone"');
  }

  const kit = root.kit;
  let repository = "";
  let tag = "";
  if (!isObject(kit)) {
    problems.push("kit must be an object with repository and tag");
  } else {
    problems.push(...unknownKeys(kit, ["repository", "tag"], "kit "));
    const repositoryProblems = checkRepository(kit.repository);
    problems.push(...repositoryProblems);
    if (repositoryProblems.length === 0) repository = String(kit.repository);
    if (typeof kit.tag !== "string" || !TAG_SHAPE.test(kit.tag)) {
      problems.push(
        `kit.tag must be a release tag such as v2.0.0${typeof kit.tag === "string" ? `, not ${show(kit.tag)}` : ""}`,
      );
    } else tag = kit.tag;
  }

  const paths: string[] = [];
  if (!Array.isArray(root.paths) || root.paths.length < 1 || root.paths.length > MAX_PATHS) {
    problems.push(`paths must be a list of 1 to ${MAX_PATHS} entries`);
  } else {
    const seen = new Set<string>();
    const seenLower = new Map<string, string>();
    for (const entry of root.paths as unknown[]) {
      if (typeof entry !== "string") {
        problems.push("every entry in paths must be a string");
        continue;
      }
      const entryProblems = checkPathEntry(entry, context.kitFiles);
      problems.push(...entryProblems);
      if (entryProblems.length > 0) continue;
      if (seen.has(entry)) {
        problems.push(`path entry ${show(entry)} is listed twice`);
        continue;
      }
      const earlier = seenLower.get(entry.toLowerCase());
      if (earlier !== undefined) {
        problems.push(
          `path entries ${show(earlier)} and ${show(entry)} differ only in letter case`,
        );
        continue;
      }
      seen.add(entry);
      seenLower.set(entry.toLowerCase(), entry);
      paths.push(entry);
      if (context.isLink) {
        const parts = entry.replace(/\/$/, "").split("/");
        for (let length = 1; length <= parts.length; length += 1) {
          const prefix = parts.slice(0, length).join("/");
          if (context.isLink(prefix)) {
            problems.push(
              `path entry ${show(entry)} is, or passes through, a symbolic link (${show(prefix)})`,
            );
            break;
          }
        }
      }
    }
  }

  const values: Record<string, string[]> = {};
  if (!isObject(root.values)) {
    problems.push("values must be an object that maps a kit file to the keys the app may set");
  } else {
    for (const [file, keys] of Object.entries(root.values)) {
      const allowed = Object.hasOwn(KIT_VALUES, file) ? KIT_VALUES[file] : undefined;
      if (allowed === undefined) {
        problems.push(`values names ${show(file)}, a kit file the app may not set keys in`);
        continue;
      }
      if (!Array.isArray(keys) || keys.length === 0) {
        problems.push(`values[${show(file)}] must be a non-empty list of keys`);
        continue;
      }
      const listed = new Set<string>();
      const accepted: string[] = [];
      for (const key of keys as unknown[]) {
        if (typeof key !== "string") {
          problems.push(`values[${show(file)}] holds a key that is not a string`);
          continue;
        }
        const segments = (key.endsWith(".+") ? key.slice(0, -2) : key).split(".");
        if (!segments.every((segment) => KEY_SEGMENT.test(segment))) {
          problems.push(`values[${show(file)}] has the malformed key ${show(key)}`);
          continue;
        }
        if (!allowed.includes(key)) {
          problems.push(
            `values[${show(file)}] may not list the key ${show(key)}: it stays the kit's`,
          );
          continue;
        }
        if (listed.has(key)) {
          problems.push(`values[${show(file)}] lists the key ${show(key)} twice`);
          continue;
        }
        listed.add(key);
        accepted.push(key);
      }
      values[file] = accepted;
    }
  }

  let detached: { on: string; record: string } | undefined;
  if (root.detached !== undefined) {
    if (upstream === "tracked") {
      problems.push('detached is only for a standalone app; remove it while upstream is "tracked"');
    } else if (!isObject(root.detached)) {
      problems.push("detached must be an object with on and record");
    } else {
      const found = root.detached;
      problems.push(...unknownKeys(found, ["on", "record"], "detached "));
      if (typeof found.on !== "string" || !isCalendarDate(found.on)) {
        problems.push("detached.on must be a date as YYYY-MM-DD");
      }
      if (typeof found.record !== "string" || !RECORD_PATH.test(found.record)) {
        problems.push("detached.record must be a path such as decisions/0005-detach-from-kit.md");
      }
      if (
        typeof found.on === "string" &&
        typeof found.record === "string" &&
        isCalendarDate(found.on) &&
        RECORD_PATH.test(found.record)
      ) {
        detached = { on: found.on, record: found.record };
      }
    }
  } else if (upstream === "standalone") {
    problems.push('detached is required while upstream is "standalone" (kit:detach writes it)');
  }

  let ruleRemoved: { on: string; record: string } | undefined;
  if (root.ruleRemoved !== undefined) {
    if (upstream === "standalone") {
      problems.push(
        "ruleRemoved is only for a tracked app; a standalone app has its detach record",
      );
    } else if (!isObject(root.ruleRemoved)) {
      problems.push("ruleRemoved must be an object with on and record");
    } else {
      const found = root.ruleRemoved;
      problems.push(...unknownKeys(found, ["on", "record"], "ruleRemoved "));
      if (typeof found.on !== "string" || !isCalendarDate(found.on)) {
        problems.push("ruleRemoved.on must be a date as YYYY-MM-DD");
      }
      if (typeof found.record !== "string" || !REMOVAL_RECORD_PATH.test(found.record)) {
        problems.push(
          "ruleRemoved.record must be a path such as docs/app/decisions/0001-remove-upgrade-rule.md",
        );
      }
      if (
        typeof found.on === "string" &&
        typeof found.record === "string" &&
        isCalendarDate(found.on) &&
        REMOVAL_RECORD_PATH.test(found.record)
      ) {
        ruleRemoved = { on: found.on, record: found.record };
      }
    }
  }

  if (problems.length > 0) return { ok: false, problems };
  const app: KitApp = {
    schemaVersion: 1,
    upstream: upstream as Upstream,
    kit: { repository, tag },
    paths,
    values,
  };
  if (detached) app.detached = detached;
  if (ruleRemoved) app.ruleRemoved = ruleRemoved;
  return { ok: true, value: app };
}

// ----------------------------------------------------------------------------------------------
// The rule block in AGENTS.md

export type RuleBlock =
  | { state: "present"; beginLine: number; endLine: number; text: string }
  | { state: "removed" }
  | { state: "detached"; line: number; on: string; record: string }
  | { state: "malformed"; problems: { line?: number; problem: string }[] };

const DETACHED_NOTE =
  /^<!-- kit-rule:stay-upgradable:detached --> This app left the secretcity dev kit on (\d{4}-\d{2}-\d{2}) and is now its own standalone repository: it takes no further kit releases\. The decision is in (decisions\/\d{4}-detach-from-kit\.md)\.$/;

/** Newlines as `\n`, one leading byte-order mark dropped. */
export function normaliseText(text: string): string {
  const unmarked = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return unmarked.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

/**
 * True when a line looks like the rule block's marker or names the rule (after NFKC, format
 * characters removed, lower case). The generators that write AGENTS.md use the same test.
 */
export function isNearMarker(line: string): boolean {
  const flat = line
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .toLowerCase();
  return (
    flat.includes("kit-rule") ||
    flat.includes("stay-upgradable") ||
    flat.includes("stay upgradable")
  );
}

/** Reads the stay-upgradable rule block out of AGENTS.md text. */
export function parseRuleBlock(text: string | undefined): RuleBlock {
  if (text === undefined) {
    return { state: "malformed", problems: [{ problem: "AGENTS.md is missing" }] };
  }
  const lines = normaliseText(text).split("\n");
  const begins: number[] = [];
  const ends: number[] = [];
  const detachedLines: number[] = [];
  lines.forEach((line, at) => {
    if (line === RULE_BEGIN) begins.push(at + 1);
    else if (line === RULE_END) ends.push(at + 1);
    else if (line.startsWith(RULE_DETACHED)) detachedLines.push(at + 1);
  });
  const markers = [...begins, ...ends];
  const inside =
    markers.length > 0 ? [Math.min(...markers), Math.max(...markers)] : ([0, 0] as const);
  const near: number[] = [];
  lines.forEach((line, at) => {
    const number = at + 1;
    if (line === RULE_BEGIN || line === RULE_END || line.startsWith(RULE_DETACHED)) return;
    if (markers.length > 0 && number >= (inside[0] ?? 0) && number <= (inside[1] ?? 0)) return;
    if (isNearMarker(line)) near.push(number);
  });

  const problems: { line?: number; problem: string }[] = [];
  if (begins.length === 1 && ends.length === 0)
    problems.push({ problem: "one begin marker and no end marker" });
  if (begins.length === 0 && ends.length === 1)
    problems.push({ problem: "no begin marker and one end marker" });
  if (begins.length > 1) problems.push({ problem: `${begins.length} begin markers` });
  if (ends.length > 1) problems.push({ problem: `${ends.length} end markers` });
  if (begins.length === 1 && ends.length === 1 && (ends[0] ?? 0) < (begins[0] ?? 0)) {
    problems.push({ line: ends[0] ?? 0, problem: "the end marker comes before the begin marker" });
  }
  for (const line of near)
    problems.push({ line, problem: `line ${line} looks like a marker but is not one` });
  if (detachedLines.length > 0 && markers.length > 0) {
    problems.push({
      line: detachedLines[0] ?? 0,
      problem: "a detached note and a rule block together",
    });
  }
  let detachedMatch: RegExpExecArray | null = null;
  if (detachedLines.length > 0) {
    const first = lines[(detachedLines[0] ?? 1) - 1] ?? "";
    detachedMatch = DETACHED_NOTE.exec(first);
    if (detachedLines.length > 1 || detachedMatch === null) {
      problems.push({
        line: detachedLines[0] ?? 0,
        problem: "the detached note is not in the kit's form",
      });
    }
  }
  if (problems.length > 0) return { state: "malformed", problems };

  if (begins.length === 1 && ends.length === 1) {
    const [beginLine = 0, endLine = 0] = [begins[0], ends[0]];
    return {
      state: "present",
      beginLine,
      endLine,
      text: lines.slice(beginLine - 1, endLine).join("\n"),
    };
  }
  if (detachedMatch && detachedLines.length === 1) {
    return {
      state: "detached",
      line: detachedLines[0] ?? 0,
      on: detachedMatch[1] ?? "",
      record: detachedMatch[2] ?? "",
    };
  }
  return { state: "removed" };
}

// ----------------------------------------------------------------------------------------------
// Free text a person supplies to `kit:detach`, and the decision record it writes

/** Why `value` is not acceptable as `--approved-by` or `--reason` (empty list: it is). Pass the value after NFC and trimming. */
export function checkFreeText(value: string, field: "approved-by" | "reason"): string[] {
  const flag = `--${field}`;
  const text = value.normalize("NFC").replace(/^ +| +$/g, "");
  if (text === "") return [`${flag} is empty.`];
  const bad = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Co}\p{Cn}\p{Cs}]/u.exec(text);
  if (bad) {
    const code = (bad[0].codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0");
    return [
      `${flag} has a control or invisible character (U+${code}); give one line of plain text.`,
    ];
  }
  const limit = field === "approved-by" ? 100 : 300;
  if ([...text].length > limit) return [`${flag} is longer than ${limit} characters.`];
  if (!/\p{L}/u.test(text)) return [`${flag} has no letter.`];
  if (field === "approved-by" && isAgentName(text)) {
    return [
      `${flag} names an agent or a tool. The approver is the person who owns this app, by name.`,
    ];
  }
  return [];
}

/** What a decision record says and why it is not valid (empty `problems`: it is). */
export interface DecisionRecord {
  problems: string[];
  /** The people the record names as having decided, read from its front matter. */
  deciders: string[];
  /** The record's own date. */
  date: string | undefined;
}

/** Why the decision record at `path` is not a valid detach record (empty list: it is). `text` is `undefined` when the file is absent. */
export function validateDetachRecord(path: string, text: string | undefined): string[] {
  return readDecisionRecord("detach", path, text).problems;
}

/** The same check for the record that lets the person remove the rule block (`kind` "remove-rule"). */
export function validateDecisionRecord(
  kind: "detach" | "remove-rule",
  path: string,
  text: string | undefined,
): string[] {
  return readDecisionRecord(kind, path, text).problems;
}

/** The folders a record's path passes through, outermost first. */
export function recordFolders(path: string): string[] {
  const parts = path.split("/").slice(0, -1);
  return parts.map((_part, at) => parts.slice(0, at + 1).join("/"));
}

/**
 * Why the record at `path` cannot be read: the file, or a folder above it, is a symbolic link (so it
 * could resolve outside the repository). `isLink` says whether a repository-relative path is one.
 */
export function recordLinkProblems(path: string, isLink: (path: string) => boolean): string[] {
  if (isLink(path)) return [`the record ${path} is a symbolic link`];
  for (const folder of recordFolders(path)) {
    if (isLink(folder)) return [`the record ${path} is in ${folder}, which is a symbolic link`];
  }
  return [];
}

/** A problem when the record's own date is not the date `kit-app.json` gives (`on`); else empty. */
export function recordDateProblems(
  record: { date: string | undefined },
  on: string,
  path: string,
  field: "detached.on" | "ruleRemoved.on",
): string[] {
  if (record.date === undefined || record.date === on) return [];
  return [`kit-app.json ${field} is ${on}, but the record ${path} is dated ${record.date}`];
}

/** `"Sam"`, `"Sam" and "Alex"`, `"Sam", "Alex" and "Kim"`: each name in double quotes. */
export function nameList(names: readonly string[]): string {
  // In double quotes, so a name can never read as more of the sentence.
  const quoted = names.map((name) => JSON.stringify(name));
  if (quoted.length <= 1) return quoted[0] ?? "";
  return `${quoted.slice(0, -1).join(", ")} and ${quoted.at(-1)}`;
}

/** The sentence every run prints for a removed rule: who, when, and where the record is. */
export function removalSentence(
  record: { deciders: readonly string[]; date?: string | undefined },
  path: string,
): string {
  return `The stay-upgradable rule was removed by ${nameList(record.deciders)} on ${record.date} (${path}).`;
}

/** The sentence every run prints for a detached app. */
export function detachSentence(
  record: { deciders: readonly string[]; date?: string | undefined },
  path: string,
): string {
  return `The app was detached from the kit, approved by ${nameList(record.deciders)} on ${record.date} (${path}).`;
}

/** Reads a decision record: its problems, and the deciders and date it names. `text` is `undefined` when the file is absent. */
export function readDecisionRecord(
  kind: "detach" | "remove-rule",
  path: string,
  text: string | undefined,
  now: Date = new Date(),
): DecisionRecord {
  const details: DecisionRecord = { problems: [], deciders: [], date: undefined };
  const refuse = (...problems: string[]): DecisionRecord => ({ ...details, problems });
  const pattern = kind === "detach" ? RECORD_PATH : REMOVAL_RECORD_PATH;
  const tag = kind === "detach" ? "detach-from-kit" : "remove-upgrade-rule";
  const heading =
    kind === "detach"
      ? "# Detach from the secretcity dev kit"
      : "# Remove the stay-upgradable rule";
  if (!pattern.test(path)) {
    return refuse(
      `the record path ${show(path)} is not ${kind === "detach" ? "decisions" : "docs/app/decisions"}/<four digits>-${tag}.md`,
    );
  }
  if (text === undefined) return refuse(`the record ${path} does not exist`);
  if (Buffer.byteLength(text, "utf8") > MAX_MANIFEST_BYTES)
    return refuse(`the record ${path} is larger than 64 KiB`);
  const front = /^---\n([\s\S]*?)\n---\n/.exec(normaliseText(text));
  if (!front) return refuse(`the record ${path} has no front matter`);
  let data: unknown;
  try {
    data = parseYaml(front[1] ?? "", { uniqueKeys: true });
  } catch {
    return refuse(`the front matter of ${path} is not valid YAML`);
  }
  if (!isObject(data)) return refuse(`the front matter of ${path} is not a map`);
  const problems: string[] = [];
  if (data.type !== "decision") problems.push(`${path} front matter needs type: decision`);
  if (data.status !== "accepted") problems.push(`${path} front matter needs status: accepted`);
  if (typeof data.date !== "string" || !isCalendarDate(data.date)) {
    problems.push(`${path} front matter needs an ISO date`);
  } else if (data.date < EARLIEST_RECORD_DATE || data.date > dayAfter(now)) {
    problems.push(
      `${path} is dated ${data.date}, outside ${EARLIEST_RECORD_DATE} to tomorrow (UTC); a decision record is dated the day it was made`,
    );
  } else details.date = data.date;
  if (!Array.isArray(data.deciders) || data.deciders.length === 0) {
    problems.push(`${path} front matter needs a non-empty deciders list`);
  } else {
    for (const decider of data.deciders as unknown[]) {
      if (typeof decider !== "string") {
        problems.push(`${path} deciders holds an entry that is not a string`);
        continue;
      }
      const trimmed = decider.normalize("NFC").replace(/^ +| +$/g, "");
      const named = checkFreeText(trimmed, "approved-by");
      for (const problem of named) {
        problems.push(`${path} deciders: ${problem.replace(/^--approved-by /, "an entry ")}`);
      }
      if (named.length === 0) details.deciders.push(trimmed);
    }
  }
  if (!Array.isArray(data.tags) || !(data.tags as unknown[]).includes(tag)) {
    problems.push(`${path} front matter needs ${tag} in tags`);
  }
  if (!normaliseText(text).split("\n").includes(heading)) {
    problems.push(`${path} is missing the heading "${heading}"`);
  }
  return { ...details, problems };
}
