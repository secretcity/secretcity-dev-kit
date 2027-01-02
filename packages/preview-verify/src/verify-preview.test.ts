/// <reference types="node" />

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vite-plus/test";
import type { PreviewBrowser } from "./preview-browser.ts";
import { listAllChecks } from "./verification-report.ts";
import { verifyPreview, type VerifyPreviewOptions } from "./verify-preview.ts";

let outDirectory: string | undefined;

afterEach(() => {
  if (outDirectory) rmSync(outDirectory, { recursive: true, force: true });
  outDirectory = undefined;
});

/** A browser double that records what it was asked to do and answers from a script. */
function fakeBrowser(script: {
  readonly consoleErrors?: readonly string[];
  readonly menu?: boolean;
  readonly contrast?: "clean" | "dark-issue";
}): PreviewBrowser & { readonly visits: string[]; readonly shots: string[] } {
  const visits: string[] = [];
  const shots: string[] = [];
  let mode = "light";
  return {
    visits,
    shots,
    async visit(path, visitMode) {
      mode = visitMode;
      visits.push(`${path} ${visitMode}`);
      return {
        status: 200,
        consoleErrors: script.consoleErrors ?? [],
        failedRequests: [],
        finalUrl: `https://preview.test${path}`,
      };
    },
    async readShell() {
      return { theme: "secretcity", currentUserMenu: script.menu ?? true, title: "Kit" };
    },
    async auditContrast() {
      return script.contrast === "dark-issue" && mode === "dark"
        ? [
            {
              kind: "text",
              ratio: 2,
              need: 4.5,
              foreground: "#111111",
              background: "#000000",
              element: "p",
            },
          ]
        : [];
    },
    async screenshot(file, width) {
      shots.push(`${file.split("/").at(-1)} ${width}`);
    },
    async close() {},
  };
}

function options(
  browser: PreviewBrowser,
  overrides: Partial<VerifyPreviewOptions> = {},
): VerifyPreviewOptions {
  outDirectory = mkdtempSync(join(tmpdir(), "preview-verify-"));
  return {
    app: "kit",
    kind: "web",
    previewUrl: "https://preview.test",
    pagePaths: ["/", "/profile"],
    outDirectory,
    credentials: {
      headers: { "CF-Access-Client-Id": "id.access" },
      secrets: ["id.access", "s3cret"],
    },
    browser,
    fetchHealth: async () => ({ status: 200, body: { status: "ok" } }),
    now: new Date("2026-11-08T03:00:00Z"),
    ...overrides,
  };
}

test("a clean Preview passes and writes the report files and a screenshot per mode and width", async () => {
  const browser = fakeBrowser({});
  const report = await verifyPreview(options(browser));
  expect(report.outcome).toBe("pass");
  expect(browser.visits).toEqual(["/ light", "/ dark", "/profile light", "/profile dark"]);
  expect(browser.shots).toHaveLength(8);
  expect(browser.shots).toContain("profile-dark-390.png 390");
  const markdown = readFileSync(join(outDirectory ?? "", "report.md"), "utf8");
  expect(markdown.startsWith("## Verification report\n")).toBe(true);
  expect(JSON.parse(readFileSync(join(outDirectory ?? "", "report.json"), "utf8")).outcome).toBe(
    "pass",
  );
});

test("the health request carries the Access headers", async () => {
  const seen: Record<string, string>[] = [];
  await verifyPreview(
    options(fakeBrowser({}), {
      fetchHealth: async (_url, headers) => {
        seen.push({ ...headers });
        return { status: 200, body: { status: "ok" } };
      },
    }),
  );
  expect(seen).toEqual([{ "CF-Access-Client-Id": "id.access" }]);
});

test("console errors, a missing menu or a dark contrast issue fail the report", async () => {
  for (const script of [
    { consoleErrors: ["boom"] },
    { menu: false },
    { contrast: "dark-issue" as const },
  ]) {
    expect((await verifyPreview(options(fakeBrowser(script)))).outcome).toBe("fail");
  }
});

test("a failing health request is reported without leaking the secret", async () => {
  const report = await verifyPreview(
    options(fakeBrowser({}), {
      fetchHealth: async () => {
        throw new Error("connect failed for s3cret");
      },
    }),
  );
  expect(report.outcome).toBe("fail");
  const text = JSON.stringify(report) + readFileSync(join(outDirectory ?? "", "report.md"), "utf8");
  expect(text).not.toContain("s3cret");
  expect(text).toContain("[redacted]");
});

test("a headless service gets the health check and skips the shell and pages", async () => {
  const browser = fakeBrowser({});
  const report = await verifyPreview(options(browser, { kind: "service" }));
  expect(report.outcome).toBe("pass");
  expect(browser.visits).toEqual([]);
  expect(report.checks.map((check) => check.status)).toEqual(["pass", "skipped"]);
});

test("--heading starts report.md with the chosen heading and leaves the report data alone", async () => {
  const report = await verifyPreview(options(fakeBrowser({}), { heading: "## UI verification" }));
  expect(report.outcome).toBe("pass");
  const markdown = readFileSync(join(outDirectory ?? "", "report.md"), "utf8");
  expect(markdown.startsWith("## UI verification\n")).toBe(true);
  expect(markdown).not.toContain("## Verification report");
});

test("site mode skips the health route and the shell, and still checks pages and screenshots", async () => {
  const browser = fakeBrowser({ menu: false });
  let healthCalls = 0;
  const report = await verifyPreview(
    options(browser, {
      kind: "site",
      pagePaths: ["/", "/posts/hello"],
      fetchHealth: async () => {
        healthCalls += 1;
        return { status: 500, body: undefined };
      },
    }),
  );
  expect(healthCalls).toBe(0);
  expect(report.outcome).toBe("pass");
  expect(report.checks.map((check) => [check.name, check.status])).toEqual([
    ["health route /api/health", "skipped"],
    ["signed-in shell renders", "skipped"],
  ]);
  expect(browser.visits).toEqual(["/ light", "/ dark", "/posts/hello light", "/posts/hello dark"]);
  expect(browser.shots).toHaveLength(8);
  expect(browser.shots).toContain("posts-hello-dark-390.png 390");
  expect(report.pages.map((page) => page.path)).toEqual(["/", "/posts/hello"]);
});

test("site mode still fails on console errors and contrast issues", async () => {
  for (const script of [{ consoleErrors: ["boom"] }, { contrast: "dark-issue" as const }]) {
    expect((await verifyPreview(options(fakeBrowser(script), { kind: "site" }))).outcome).toBe(
      "fail",
    );
  }
});

test("a page whose step never resolves is named, failed, recovered from, and the next page still runs", async () => {
  const base = fakeBrowser({});
  const calls: string[] = [];
  const browser: PreviewBrowser & { readonly visits: string[] } = {
    ...base,
    async visit(path, mode) {
      calls.push(`visit ${path} ${mode}`);
      return base.visit(path, mode);
    },
    async auditContrast() {
      const current = calls.at(-1) ?? "";
      if (current === "visit /findings dark") return new Promise<never>(() => {});
      return [];
    },
    async recover() {
      calls.push("recover");
    },
  };
  const report = await verifyPreview(
    options(browser, { pagePaths: ["/findings", "/profile"], pageTimeoutMs: 30 }),
  );
  expect(report.outcome).toBe("fail");
  const timeout = listAllChecks(report).find(
    (check) => check.name === "/findings finishes in time",
  );
  expect(timeout?.status).toBe("fail");
  expect(timeout?.detail).toBe("page /findings (dark) stopped after 0.03 s in contrast audit");
  expect(calls).toEqual([
    "visit /findings light",
    "visit /findings dark",
    "recover",
    "visit /profile light",
    "visit /profile dark",
  ]);
  expect(report.pages.find((page) => page.path === "/profile")?.timedOut).toBeUndefined();
  expect(listAllChecks(report).some((check) => check.name === "/profile finishes in time")).toBe(
    false,
  );
  expect(readFileSync(join(outDirectory ?? "", "report.md"), "utf8")).toContain(
    "page /findings (dark) stopped after",
  );
});

test("work abandoned by a timeout records nothing more once it wakes", async () => {
  const base = fakeBrowser({});
  let release: () => void = () => {};
  const browser: PreviewBrowser = {
    ...base,
    async screenshot(file, width) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await base.screenshot(file, width);
    },
  };
  const report = await verifyPreview(options(browser, { pagePaths: ["/"], pageTimeoutMs: 20 }));
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  expect(report.pages[0]?.timedOut?.step).toBe("screenshot 1280px");
  expect(report.pages[0]?.screenshots).toEqual([]);
});

test("a browser call that throws fails that page only", async () => {
  const base = fakeBrowser({});
  const browser: PreviewBrowser = {
    ...base,
    async visit(path, mode) {
      if (path === "/bad") throw new Error("target closed");
      return base.visit(path, mode);
    },
  };
  const report = await verifyPreview(options(browser, { pagePaths: ["/bad", "/profile"] }));
  expect(report.outcome).toBe("fail");
  expect(report.pages[1]?.screenshots).toHaveLength(4);
  expect(report.pages[0]?.consoleErrors[0]).toBe(
    "page /bad (light) failed in visit: target closed",
  );
});

test.each([undefined, 403, 500])(
  "a dark navigation returning %s fails even without a console or request error",
  async (status) => {
    const base = fakeBrowser({});
    const browser: PreviewBrowser = {
      ...base,
      async visit(path, mode) {
        const visit = await base.visit(path, mode);
        return mode === "dark" && path === "/" ? { ...visit, status } : visit;
      },
    };
    const report = await verifyPreview(options(browser));
    expect(report.outcome).toBe("fail");
    const loads = listAllChecks(report).filter((check) => check.name.endsWith(" loads"));
    expect(loads.map((check) => check.status)).toEqual(["fail", "pass"]);
    expect(loads[0]?.detail).toContain(
      status === undefined ? "dark navigation did not complete" : `dark HTTP ${status}`,
    );
    expect(report.pages[1]?.screenshots).toHaveLength(4);
  },
);

test("a good dark visit cannot replace a failed light navigation", async () => {
  const base = fakeBrowser({});
  const browser: PreviewBrowser = {
    ...base,
    async visit(path, mode) {
      const visit = await base.visit(path, mode);
      return mode === "light" ? { ...visit, status: 503 } : visit;
    },
  };
  const report = await verifyPreview(options(browser));
  expect(report.outcome).toBe("fail");
  expect(listAllChecks(report).find((check) => check.name === "/ loads")?.detail).toContain(
    "light HTTP 503",
  );
});

test("each page keeps its own screenshots even when the file names would coincide", async () => {
  const browser = fakeBrowser({});
  const pagePaths = [
    "/",
    "/home",
    "/admin/users",
    "/admin-users",
    "/ADMIN/Users",
    "/admin-users-2",
  ];
  const report = await verifyPreview(options(browser, { pagePaths }));
  const files = report.pages.flatMap((page) => page.screenshots.map((shot) => shot.file));
  expect(report.outcome).toBe("pass");
  expect(new Set(files).size).toBe(4 * pagePaths.length);
  expect(new Set(browser.shots).size).toBe(files.length);
  expect(files).toContain("screenshots/home-light-1280.png");
  expect(files).toContain("screenshots/admin-users-2-dark-390.png");
});

test("a static site requires at least one page", async () => {
  const report = await verifyPreview(options(fakeBrowser({}), { kind: "site", pagePaths: [] }));
  expect(report.outcome).toBe("fail");
  expect(
    listAllChecks(report).some(
      (check) => check.status === "fail" && check.detail === "no page was checked",
    ),
  ).toBe(true);
});

test("only the Preview origin can supply the service health result", async () => {
  const calls: string[] = [];
  const report = await verifyPreview(
    options(fakeBrowser({}), {
      kind: "service",
      healthPath: "https://elsewhere.test/health",
      credentials: { headers: {}, secrets: [] },
      fetchHealth: async (url) => {
        calls.push(url);
        return { status: 200, body: { status: "ok" } };
      },
    }),
  );
  expect(calls).toEqual([]);
  expect(report.outcome).toBe("fail");
});
