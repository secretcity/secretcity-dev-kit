import type { CheckResult, ContrastIssue, FailedRequest } from "./verification-report.ts";

/** What the signed-in shell looks like in the loaded page. */
export interface ShellSnapshot {
  /** `data-theme` on the document root, or `null` when absent. */
  readonly theme: string | null;
  /** True when the enabled current-user menu button is in the page. */
  readonly currentUserMenu: boolean;
  /** Title of the page; an Access sign-in page is not the app. */
  readonly title: string;
}

/** A request outcome observed in the browser. */
export interface ObservedRequest {
  readonly url: string;
  readonly status: number | undefined;
  /** The browser's failure text, e.g. `net::ERR_CONNECTION_REFUSED`; empty for an answered request. */
  readonly failureText: string;
}

/** The theme an app has when `service.yaml` `brand.theme` is not set. */
export const DEFAULT_THEME = "secretcity";

/** The path to fetch for the health check when the app does not name one. */
export const DEFAULT_HEALTH_PATH = "/api/health";

/** The pages checked when `--pages` is not given. */
export const DEFAULT_PAGE_PATHS: readonly string[] = ["/", "/profile"];

/** The pages checked in `--site` mode when `--pages` is not given: a static site has no `/profile`. */
export const DEFAULT_SITE_PAGE_PATHS: readonly string[] = ["/"];

/** Parses `--pages /,/profile` into unique rooted paths; rejects anything that is not a path. */
export function parsePagePaths(list: string): readonly string[] {
  const paths = list
    .split(",")
    .map((path) => path.trim())
    .filter((path) => path !== "");
  for (const path of paths) {
    if (!path.startsWith("/") || path.startsWith("//") || /\s/.test(path)) {
      throw new Error(`preview-verify: --pages entry "${path}" is not a path starting with "/".`);
    }
  }
  return [...new Set(paths)];
}

/** Removes every secret value from text, so a failure message can never carry a credential. */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  return secrets
    .filter((secret) => secret !== "")
    .reduce((redacted, secret) => redacted.replaceAll(secret, "[redacted]"), text);
}

/**
 * Keeps a request only when it is a same-origin failure: a request that never completed (except a
 * navigation abort) or one answered with a 4xx/5xx status. Cross-origin requests are not the app's.
 */
export function toFailedRequest(
  request: ObservedRequest,
  previewUrl: string,
): FailedRequest | undefined {
  let origin: string;
  try {
    origin = new URL(request.url).origin;
  } catch {
    return undefined;
  }
  if (origin !== new URL(previewUrl).origin) return undefined;
  if (request.failureText !== "") {
    return request.failureText.includes("ERR_ABORTED")
      ? undefined
      : { url: request.url, status: undefined, reason: request.failureText };
  }
  return request.status !== undefined && request.status >= 400
    ? { url: request.url, status: request.status, reason: `HTTP ${request.status}` }
    : undefined;
}

/** Judges the health route response: 200 and `{ "status": "ok" }`. */
export function evaluateHealthResponse(
  healthPath: string,
  status: number,
  body: unknown,
): CheckResult {
  const healthy =
    status === 200 &&
    body !== null &&
    typeof body === "object" &&
    "status" in body &&
    body.status === "ok";
  return {
    name: `health route ${healthPath}`,
    status: healthy ? "pass" : "fail",
    detail: healthy ? "HTTP 200, status ok" : `HTTP ${status}, expected 200 with status "ok"`,
  };
}

/**
 * Judges the signed-in shell: the app's own theme on the root (`service.yaml` `brand.theme`, so an
 * overlay with its own theme passes and a shell that lost its theme fails) and the current-user menu.
 */
export function evaluateShell(
  snapshot: ShellSnapshot,
  expectedTheme: string = DEFAULT_THEME,
): CheckResult {
  const problems = [
    snapshot.theme === expectedTheme
      ? undefined
      : `data-theme is ${JSON.stringify(snapshot.theme)}, expected ${JSON.stringify(expectedTheme)}`,
    snapshot.currentUserMenu
      ? undefined
      : "no enabled current-user menu (not signed in, or the directory did not load)",
  ].filter((problem): problem is string => problem !== undefined);
  return {
    name: "signed-in shell renders",
    status: problems.length === 0 ? "pass" : "fail",
    detail:
      problems.length === 0
        ? `data-theme="${snapshot.theme}", current-user menu present`
        : problems.join("; "),
  };
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/** Reads the in-page contrast audit's result defensively; an unreadable result is one issue. */
export function parseContrastAuditResult(value: unknown): readonly ContrastIssue[] {
  if (
    value === null ||
    typeof value !== "object" ||
    !("issues" in value) ||
    !Array.isArray(value.issues)
  ) {
    return [
      {
        kind: "audit-error",
        ratio: 0,
        need: 0,
        foreground: "",
        background: "",
        element: "the in-page contrast audit returned no result",
      },
    ];
  }
  return value.issues.flatMap((entry: unknown): ContrastIssue[] => {
    if (entry === null || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const label = textOf(record.text);
    return [
      {
        kind: textOf(record.kind) || "unknown",
        ratio: typeof record.ratio === "number" ? record.ratio : 0,
        need: typeof record.need === "number" ? record.need : 0,
        foreground: textOf(record.fg),
        background: textOf(record.bg),
        element: label === "" ? textOf(record.tag) : `${textOf(record.tag)} "${label}"`,
      },
    ];
  });
}

/** A file-name-safe slug of a page path: `/` is `home`, `/admin/users` is `admin-users`. */
export function pageSlug(path: string): string {
  const slug = path.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug === "" ? "home" : slug.toLowerCase();
}
