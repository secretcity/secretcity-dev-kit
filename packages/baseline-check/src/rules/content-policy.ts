/**
 * Reads the Content Security Policies of a `_headers` file the way a browser and the platform do,
 * so the rules judge what will be enforced and not what the text looks like:
 *
 * - every policy line is read, in every rule of the file, not only the first;
 * - a `! Content-Security-Policy` line detaches the policy for that rule's paths;
 * - a directive's name is case-insensitive, and the first directive of a name wins: a later
 *   `frame-src` after an earlier `FRAME-SRC` is ignored;
 * - a frame is governed by `frame-src`, else `child-src`, else `default-src`; with none of the
 *   three, any origin may be framed.
 */

/** One policy as a browser holds it: lower-cased directive names, the first of each kept. */
export interface ParsedPolicy {
  /** The policy as written. */
  readonly text: string;
  /** Directive name (lower case) to its sources as written, first directive of a name wins. */
  readonly directives: ReadonlyMap<string, readonly string[]>;
}

/** One rule of a `_headers` file (a path line and the header lines under it), as it touches the policy. */
export interface HeaderRulePolicies {
  /** The rule's path line, such as `/*` or `/embed/*`. */
  readonly path: string;
  /** 1-based line of the path line. */
  readonly line: number;
  /** Every `Content-Security-Policy` the rule sets, with its 1-based line. */
  readonly policies: readonly { readonly policy: ParsedPolicy; readonly line: number }[];
  /** 1-based line of a `! Content-Security-Policy` that detaches the policy for these paths. */
  readonly detachedAt: number | undefined;
}

const POLICY_HEADER = "content-security-policy";

/** Parses one policy. Empty directives are skipped; a repeated name keeps its first sources. */
export function parsePolicy(text: string): ParsedPolicy {
  const directives = new Map<string, readonly string[]>();
  for (const part of text.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/);
    if (name === undefined || name === "") continue;
    const key = name.toLowerCase();
    if (!directives.has(key)) directives.set(key, sources);
  }
  return { text: text.trim(), directives };
}

/** Reads every rule of a `_headers` file that sets or detaches a Content Security Policy. */
export function readHeaderPolicies(headersText: string): readonly HeaderRulePolicies[] {
  const rules: {
    path: string;
    line: number;
    policies: { policy: ParsedPolicy; line: number }[];
    detachedAt: number | undefined;
  }[] = [];
  let current: (typeof rules)[number] | undefined;
  headersText.split("\n").forEach((raw, index) => {
    const line = index + 1;
    const text = raw.replace(/\r$/, "");
    if (text.trim() === "" || text.trimStart().startsWith("#")) return;
    if (!/^\s/.test(text)) {
      current = { path: text.trim(), line, policies: [], detachedAt: undefined };
      rules.push(current);
      return;
    }
    if (current === undefined) return;
    const detach = /^\s*!\s*([^\s:]+)\s*$/.exec(text);
    if (detach) {
      if (detach[1]?.toLowerCase() === POLICY_HEADER) current.detachedAt = line;
      return;
    }
    const header = /^\s*([^\s:]+)\s*:\s*(.*)$/.exec(text);
    if (header && header[1]?.toLowerCase() === POLICY_HEADER) {
      current.policies.push({ policy: parsePolicy(header[2] ?? ""), line });
    }
  });
  return rules.filter((rule) => rule.policies.length > 0 || rule.detachedAt !== undefined);
}

/** The directive that governs frames in a policy, and its sources; `undefined` when nothing does. */
export function effectiveFrameSources(
  policy: ParsedPolicy,
): { readonly directive: string; readonly sources: readonly string[] } | undefined {
  for (const directive of ["frame-src", "child-src", "default-src"]) {
    const sources = policy.directives.get(directive);
    if (sources !== undefined) return { directive, sources };
  }
  return undefined;
}

/** A source as a browser compares it: keywords, schemes and hosts are case-insensitive. */
export function normaliseSource(source: string): string {
  return source.toLowerCase();
}

/**
 * True for a source that names who may frame the app precisely: `'none'`, `'self'` or one exact
 * https origin. A wildcard, a bare scheme or a wildcard host lets strangers frame it.
 */
export function isExactAncestor(source: string): boolean {
  const value = normaliseSource(source);
  if (value === "'none'" || value === "'self'") return true;
  return /^https:\/\/[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:\d+)?$/.test(value);
}
