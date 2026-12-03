import { resolve } from "node:path";
import type { Plugin } from "vite-plus";
import { PATTERNS } from "../src/patterns/registry.ts";
import { readReleaseInfo } from "./release-info.ts";
import { SITE_FILE_TYPES, renderSiteFiles } from "./site-files.ts";

/** Folder of the repository, two levels above `apps/reference`. */
const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

/**
 * Writes `llms.txt`, `patterns.json` and `version.json` into the build, and serves them from the
 * dev server, all from the pattern registry and the release, so they cannot drift from the pages.
 */
export function siteFiles(): Plugin {
  const render = () => renderSiteFiles(readReleaseInfo(REPO_ROOT), PATTERNS, REPO_ROOT);
  return {
    name: "kit-site-files",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const name = (request.url ?? "").split("?")[0]?.replace(/^\//, "") ?? "";
        const contentType = SITE_FILE_TYPES[name];
        const body = contentType === undefined ? undefined : render()[name];
        if (contentType === undefined || body === undefined) return next();
        response.setHeader("content-type", contentType);
        response.end(body);
        return undefined;
      });
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(render())) {
        this.emitFile({ type: "asset", fileName, source });
      }
    },
  };
}
