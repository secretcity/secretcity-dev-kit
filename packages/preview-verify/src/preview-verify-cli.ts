import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { parse as parseYaml } from "yaml";
import { readAccessCredentials } from "./access-credentials.ts";
import { findChromeExecutable } from "./find-chrome.ts";
import {
  DEFAULT_PAGE_PATHS,
  DEFAULT_THEME,
  DEFAULT_SITE_PAGE_PATHS,
  parsePagePaths,
  redactSecrets,
} from "./page-checks.ts";
import { launchPreviewBrowser } from "./preview-browser.ts";
import { DEFAULT_HEADING_TEXT, formatReportHeading } from "./verification-report.ts";
import { PAGE_TIMEOUT_MS, verifyPreview } from "./verify-preview.ts";

const USAGE =
  "Usage: preview-verify --url <preview url> --app-dir <dir> [--pages /,/profile] [--out <dir>] [--health /api/health] [--heading <text>] [--page-timeout <seconds>] [--site] [--json]";

/** The app identity `preview-verify` reads from the nearest service.yaml. */
export interface AppIdentity {
  readonly app: string;
  readonly kind: "web" | "service";
  /** `brand.theme`, the `data-theme` the shell must carry. */
  readonly theme: string;
}

function themeOf(brand: unknown): string {
  const theme =
    brand !== null && typeof brand === "object" ? (brand as { theme?: unknown }).theme : undefined;
  return typeof theme === "string" && theme.trim() !== "" ? theme.trim() : DEFAULT_THEME;
}

/** Reads `app`, `kind` and `brand.theme` from the nearest service.yaml at or above the app folder. */
export function readAppIdentity(appDirectory: string): AppIdentity {
  for (let directory = appDirectory; ; directory = dirname(directory)) {
    const path = join(directory, "service.yaml");
    if (existsSync(path)) {
      const parsed: unknown = parseYaml(readFileSync(path, "utf8"));
      const record =
        parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      return {
        app: typeof record.app === "string" ? record.app : "(unknown)",
        kind: record.kind === "service" ? "service" : "web",
        theme: themeOf(record.brand),
      };
    }
    if (dirname(directory) === directory) {
      return { app: "(unknown)", kind: "web", theme: DEFAULT_THEME };
    }
  }
}

/** Runs the command line and returns the exit code: 0 pass, 1 a check failed, 2 bad usage or setup. */
export async function runCommandLine(
  argv: readonly string[],
  workingDirectory: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<number> {
  let values;
  let heading: string;
  let pageTimeoutMs: number;
  try {
    values = parseArgs({
      args: [...argv],
      options: {
        url: { type: "string" },
        "app-dir": { type: "string" },
        pages: { type: "string" },
        out: { type: "string" },
        health: { type: "string" },
        heading: { type: "string", default: DEFAULT_HEADING_TEXT },
        "page-timeout": { type: "string" },
        site: { type: "boolean" },
        json: { type: "boolean" },
      },
      strict: true,
    }).values;
    if (!values.url || !values["app-dir"]) throw new Error("--url and --app-dir are required");
    new URL(values.url);
    heading = formatReportHeading(values.heading);
    const seconds = values["page-timeout"];
    pageTimeoutMs = seconds === undefined ? PAGE_TIMEOUT_MS : Number(seconds) * 1000;
    if (seconds !== undefined && !(Number(seconds) > 0)) {
      throw new Error("--page-timeout must be a positive number of seconds");
    }
  } catch (error) {
    console.error(
      `preview-verify: ${error instanceof Error ? error.message : String(error)}\n${USAGE}`,
    );
    return 2;
  }
  const appDirectory = resolve(workingDirectory, values["app-dir"]);
  let credentials;
  try {
    credentials = readAccessCredentials(env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
  try {
    const pagePaths = values.pages
      ? parsePagePaths(values.pages)
      : values.site
        ? DEFAULT_SITE_PAGE_PATHS
        : DEFAULT_PAGE_PATHS;
    const identity = readAppIdentity(appDirectory);
    const outDirectory = resolve(
      workingDirectory,
      values.out ?? join(appDirectory, ".cloudflare", "preview-verify"),
    );
    const browser = await launchPreviewBrowser({
      executablePath: findChromeExecutable({ env, platform: process.platform, exists: existsSync }),
      previewUrl: values.url,
      credentials,
    });
    try {
      const report = await verifyPreview({
        ...identity,
        ...(values.site ? { kind: "site" as const } : {}),
        heading,
        previewUrl: values.url,
        pagePaths,
        ...(values.health === undefined ? {} : { healthPath: values.health }),
        outDirectory,
        pageTimeoutMs,
        credentials,
        browser,
        fetchHealth: async (url, headers) => {
          const response = await fetch(url, {
            headers: { ...headers, accept: "application/json" },
          });
          return { status: response.status, body: await response.json().catch(() => undefined) };
        },
        now: new Date(),
      });
      console.log(
        values.json
          ? JSON.stringify(report, null, 2)
          : `preview-verify ${report.outcome}: ${report.app} at ${report.previewUrl}\nReport: ${join(outDirectory, "report.md")}`,
      );
      return report.outcome === "pass" ? 0 : 1;
    } finally {
      await browser.close();
    }
  } catch (error) {
    console.error(
      redactSecrets(error instanceof Error ? error.message : String(error), credentials.secrets),
    );
    return 2;
  }
}
