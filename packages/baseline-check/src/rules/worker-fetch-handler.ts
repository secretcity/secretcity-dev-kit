import type { BaselineProject, ProjectFile } from "../baseline-check-types.ts";
import { blankComments } from "./rule-helpers.ts";

/**
 * Whether a Worker's main module exports a `fetch` handler: `present`, `absent` (queue, workflow
 * or cron-only Workers) or `unknown` when the heuristic cannot tell, which callers treat as present.
 */
export type FetchHandlerPresence = "present" | "absent" | "unknown";

const MAX_REEXPORT_DEPTH = 4;

/**
 * The characters directly inside the first `{ ... }` at or after `from`, with nested brackets
 * collapsed to their delimiters (`fetch(request) { ... }` becomes `fetch() {}`).
 */
function topLevelMembers(text: string, from: number): string | undefined {
  const open = text.indexOf("{", from);
  if (open === -1) return undefined;
  let depth = 0;
  let members = "";
  for (let index = open; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (character === '"' || character === "'" || character === "`") {
      let end = index + 1;
      while (end < text.length && text[end] !== character) end += text[end] === "\\" ? 2 : 1;
      if (depth === 1) members += "_";
      index = end;
    } else if (character === "{" || character === "(" || character === "[") {
      if (depth === 1) members += character;
      depth += 1;
    } else if (character === "}" || character === ")" || character === "]") {
      depth -= 1;
      if (depth === 0) return members;
      if (depth === 1) members += character;
    } else if (depth === 1) {
      members += character;
    }
  }
  return undefined;
}

/** `absent` when the member list of an object or class has no `fetch`, `unknown` on a spread. */
function presenceInMembers(members: string): FetchHandlerPresence {
  if (/\.\.\./.test(members)) return "unknown";
  return /(?<![\w$.])(?:fetch|"fetch"|'fetch')(?![\w$])\s*(?:$|[(:,<=])/.test(members)
    ? "present"
    : "absent";
}

function resolveSibling(
  project: BaselineProject,
  from: ProjectFile,
  specifier: string,
): ProjectFile | undefined {
  const directory = from.path.replace(/[^/]*$/, "");
  const base = `${directory}${specifier.replace(/^\.\//, "")}`.replace(/\.[cm]?[jt]sx?$/, "");
  return project.workerFiles.find((file) => file.path.replace(/\.[cm]?[jt]sx?$/, "") === base);
}

/** Presence of `fetch` in the thing a name refers to (`const NAME = { ... }` or `class NAME`). */
function presenceOfNamedValue(text: string, name: string): FetchHandlerPresence {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const declaration = new RegExp(
    `(?:\\b(?:const|let|var)\\s+${escaped}\\b[^=;{]*=\\s*(?=\\{)|\\bclass\\s+${escaped}\\b)`,
  ).exec(text);
  if (!declaration) return "unknown";
  const members = topLevelMembers(text, declaration.index + declaration[0].length);
  return members === undefined ? "unknown" : presenceInMembers(members);
}

function presenceOfDefaultExport(
  project: BaselineProject,
  file: ProjectFile,
  depth: number,
): FetchHandlerPresence {
  const text = blankComments(file.text);

  const inline = /\bexport\s+default\s+(?:(abstract\s+)?(class)\b|(\{)|([A-Za-z_$][\w$]*))/.exec(
    text,
  );
  if (inline) {
    if (inline[3] === "{" || inline[2] === "class") {
      const members = topLevelMembers(
        text,
        inline.index + inline[0].length - (inline[3] === "{" ? 1 : 0),
      );
      return members === undefined ? "unknown" : presenceInMembers(members);
    }
    return presenceOfNamedValue(text, inline[4] ?? "");
  }

  const reexport = /\bexport\s*\{([^}]*)\}\s*from\s*["'](\.[^"']*)["']/g;
  for (const match of text.matchAll(reexport)) {
    if (!/(^|,)\s*default\b/.test(match[1] ?? "")) continue;
    if (depth >= MAX_REEXPORT_DEPTH) return "unknown";
    const target = resolveSibling(project, file, match[2] ?? "");
    return target ? presenceOfDefaultExport(project, target, depth + 1) : "unknown";
  }

  const aliased = /\bexport\s*\{[^}]*\b([A-Za-z_$][\w$]*)\s+as\s+default\b[^}]*\}(?!\s*from)/.exec(
    text,
  );
  if (aliased) return presenceOfNamedValue(text, aliased[1] ?? "");

  return /\bexport\b/.test(text) ? "absent" : "unknown";
}

/**
 * Detects whether the Worker's main module (the configured entrypoint, following `export { default } from`
 * re-exports) has a `fetch` handler. Heuristic and purely textual: the default export is an
 * object literal or class, directly or through a `const`, and its top-level members are scanned
 * for `fetch`. A module with no default export at all (named `WorkerEntrypoint`, Durable Object
 * and Workflow classes only) is `absent`. Anything else (`export default app`, a spread, a call
 * expression, an unreadable file) is `unknown`, so the rules that need a handler still run.
 */
export function detectFetchHandler(project: BaselineProject): FetchHandlerPresence {
  const main = project.workerConfig.data?.main;
  if (typeof main !== "string") return "unknown";
  const mainPath = project.relativePath(`${project.configRoot}/${main}`);
  const mainFile = project.workerFiles.find((file) => file.path === mainPath);
  return mainFile ? presenceOfDefaultExport(project, mainFile, 0) : "unknown";
}
