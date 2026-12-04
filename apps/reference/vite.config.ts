import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";
import { defineConfig } from "vite-plus";
import { readReleaseInfo } from "./build/release-info.ts";
import { siteFiles } from "./build/site-files-plugin.ts";

/**
 * Pre-bundled for tests: importing a page through Kumo and the icon set reads about 4,800 module
 * files, which took more than 10 s on the shared CI runner's network disk. The bundles import
 * React itself from node_modules, and react-dom is bundled once for components and the server
 * renderer alike, so there is one React.
 */
const UI_TEST_DEPENDENCIES = [
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/server",
  "@cloudflare/kumo",
  "@phosphor-icons/react",
];

// The reference site: a static single-page app. No Worker, no sign-in, sample data only.
export default defineConfig(({ mode }) => ({
  // The release the pages show in their Code view and links: the root package.json version and Git.
  define: {
    __KIT_RELEASE__: JSON.stringify(readReleaseInfo(resolve(import.meta.dirname, "..", ".."))),
  },
  test: {
    // Rendering a page through Kumo loads thousands of modules on first use. See docs/vite-plus.md, "Test timeouts".
    testTimeout: 15_000,
    hookTimeout: 15_000,
    server: { deps: { inline: UI_TEST_DEPENDENCIES } },
    deps: { optimizer: { ssr: { enabled: true, include: UI_TEST_DEPENDENCIES } } },
  },
  plugins:
    mode === "test"
      ? []
      : [
          // File-based routes: src/routes -> src/routeTree.gen.ts (committed). It runs before React.
          tanstackRouter({ target: "react", autoCodeSplitting: true }),
          react(),
          tailwindcss(),
          // /llms.txt, /patterns.json and /version.json, from the pattern registry.
          siteFiles(),
        ],
}));
