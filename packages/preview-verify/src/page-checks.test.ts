import { describe, expect, test } from "vite-plus/test";
import {
  evaluateHealthResponse,
  evaluateShell,
  pageSlug,
  parseContrastAuditResult,
  parsePagePaths,
  redactSecrets,
  toFailedRequest,
  unboundTahananProbe,
} from "./page-checks.ts";

const PREVIEW = "https://pr-4-kit.example.workers.dev/";

describe("toFailedRequest", () => {
  test("reports same-origin 4xx and 5xx answers and connection failures", () => {
    expect(
      toFailedRequest({ url: `${PREVIEW}api/app/me`, status: 500, failureText: "" }, PREVIEW),
    ).toEqual({ url: `${PREVIEW}api/app/me`, status: 500, reason: "HTTP 500" });
    expect(
      toFailedRequest(
        { url: `${PREVIEW}a.js`, status: undefined, failureText: "net::ERR_CONNECTION_RESET" },
        PREVIEW,
      ),
    ).toEqual({ url: `${PREVIEW}a.js`, status: undefined, reason: "net::ERR_CONNECTION_RESET" });
  });

  test("ignores successes, redirects, navigation aborts and other origins", () => {
    expect(
      toFailedRequest({ url: PREVIEW, status: 200, failureText: "" }, PREVIEW),
    ).toBeUndefined();
    expect(
      toFailedRequest({ url: PREVIEW, status: 302, failureText: "" }, PREVIEW),
    ).toBeUndefined();
    expect(
      toFailedRequest(
        { url: PREVIEW, status: undefined, failureText: "net::ERR_ABORTED" },
        PREVIEW,
      ),
    ).toBeUndefined();
    expect(
      toFailedRequest({ url: "https://cdn.example/x.js", status: 404, failureText: "" }, PREVIEW),
    ).toBeUndefined();
    expect(
      toFailedRequest({ url: "not a url", status: 500, failureText: "" }, PREVIEW),
    ).toBeUndefined();
  });
});

describe("unboundTahananProbe", () => {
  const url = `${PREVIEW}_tahanan/health`;
  const response = { url, method: "GET", status: 404, resourceType: "fetch", redirected: false };
  const diagnostic =
    "Failed to load resource: the server responded with a status of 404 (Not Found)";

  test("only a direct GET to this Preview's exact probe can be absent", () => {
    const probe = unboundTahananProbe(PREVIEW);
    expect(probe.accepts(response)).toBe(true);
    expect(probe.accepts({ ...response, resourceType: "xhr" })).toBe(true);
    for (const change of [
      { method: "POST" },
      { method: "HEAD" },
      { resourceType: "document" },
      { resourceType: "script" },
      { redirected: true },
      { url: "https://other.example/_tahanan/health" },
      { url: `${url}?extra=1` },
      { url: `${url}/` },
      { url: `${PREVIEW}api/health` },
      { status: 200 },
      { status: 401 },
      { status: 403 },
      { status: 500 },
      { status: 503 },
    ]) {
      expect(probe.accepts({ ...response, ...change })).toBe(false);
    }
    const failureText = "net::ERR_CONNECTION_RESET";
    expect(toFailedRequest({ url, status: undefined, failureText }, PREVIEW)).toBeDefined();
    expect(evaluateHealthResponse("/_tahanan/health", 404, {})).toMatchObject({ status: "fail" });
  });

  test("only one matching Chrome diagnostic is covered per response, in either order", () => {
    const probe = unboundTahananProbe(PREVIEW);
    expect(probe.deferDiagnostic(url, diagnostic, 1)).toBe(false);
    expect(probe.deferDiagnostic(url, "application error", 0)).toBe(false);
    expect(probe.deferDiagnostic(undefined, diagnostic, 0)).toBe(false);
    expect(probe.deferDiagnostic(PREVIEW, diagnostic, 0)).toBe(false);
    expect(probe.deferDiagnostic(url, diagnostic, 0)).toBe(true);
    expect(probe.unmatched()).toEqual([diagnostic]);
    expect(probe.accepts(response)).toBe(true);
    expect(probe.unmatched()).toEqual([]);
    expect(probe.deferDiagnostic(url, diagnostic, 0)).toBe(true);
    expect(probe.unmatched()).toEqual([diagnostic]);
  });
});

describe("evaluateShell", () => {
  test("passes with the secretcity theme and an enabled current-user menu", () => {
    expect(evaluateShell({ theme: "secretcity", currentUserMenu: true, title: "Kit" }).status).toBe(
      "pass",
    );
  });

  test.each(["secretcity", "secretcity-ops"])("accepts the %s theme and names it", (theme) => {
    const result = evaluateShell({ theme, currentUserMenu: true, title: "Kit" });
    expect(result.status).toBe("pass");
    expect(result.detail).toContain(`data-theme="${theme}"`);
  });

  test.each(["secretcity-opsx", "Secretcity", "secretcity-", ""])(
    "rejects the near miss %j",
    (theme) => {
      const result = evaluateShell({ theme, currentUserMenu: true, title: "Kit" });
      expect(result.status).toBe("fail");
      expect(result.detail).toContain(`data-theme is ${JSON.stringify(theme)}`);
      expect(result.detail).toContain('"secretcity", "secretcity-ops"');
    },
  );

  test("says what is missing", () => {
    const result = evaluateShell({ theme: null, currentUserMenu: false, title: "Sign in" });
    expect(result.status).toBe("fail");
    expect(result.detail).toContain(
      'data-theme is null, expected one of "secretcity", "secretcity-ops"',
    );
    expect(result.detail).toContain("no enabled current-user menu");
  });
});

describe("evaluateHealthResponse", () => {
  test("needs HTTP 200 and status ok", () => {
    expect(evaluateHealthResponse("/api/health", 200, { status: "ok" }).status).toBe("pass");
    expect(evaluateHealthResponse("/api/health", 200, { status: "down" }).status).toBe("fail");
    expect(evaluateHealthResponse("/api/health", 403, undefined).status).toBe("fail");
  });
});

describe("parseContrastAuditResult", () => {
  test("maps the in-page issues to report issues", () => {
    expect(
      parseContrastAuditResult({
        issues: [
          {
            kind: "text",
            ratio: 2.5,
            need: 4.5,
            fg: "#888888",
            bg: "#ffffff",
            tag: "p",
            text: "Hello",
          },
          { kind: "icon", ratio: 1.1, need: 3, fg: "#eeeeee", bg: "#ffffff", tag: "svg", text: "" },
        ],
      }),
    ).toEqual([
      {
        kind: "text",
        ratio: 2.5,
        need: 4.5,
        foreground: "#888888",
        background: "#ffffff",
        element: 'p "Hello"',
      },
      {
        kind: "icon",
        ratio: 1.1,
        need: 3,
        foreground: "#eeeeee",
        background: "#ffffff",
        element: "svg",
      },
    ]);
  });

  test("treats an unreadable result as a failing issue, never as a pass", () => {
    expect(parseContrastAuditResult(undefined)[0]?.kind).toBe("audit-error");
    expect(parseContrastAuditResult({ error: "boom" })[0]?.kind).toBe("audit-error");
  });
});

describe("small helpers", () => {
  test("parsePagePaths keeps rooted, unique paths and rejects the rest", () => {
    expect(parsePagePaths("/, /profile,/profile")).toEqual(["/", "/profile"]);
    expect(() => parsePagePaths("profile")).toThrow(/not a path/);
    expect(() => parsePagePaths("//evil.test")).toThrow(/not a path/);
    expect(() => parsePagePaths("/\\other.test")).toThrow(/not a path/);
    expect(() => parsePagePaths(" , ")).toThrow(/--pages/);
  });

  test("pageSlug makes file-name-safe names", () => {
    expect(pageSlug("/")).toBe("home");
    expect(pageSlug("/admin/Users")).toBe("admin-users");
  });

  test("redactSecrets removes every secret value", () => {
    expect(redactSecrets("id=abc secret=xyz again xyz", ["abc", "xyz", ""])).toBe(
      "id=[redacted] secret=[redacted] again [redacted]",
    );
  });
});
