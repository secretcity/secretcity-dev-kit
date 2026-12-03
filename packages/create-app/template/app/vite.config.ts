import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite-plus";

/**
 * Pre-bundled for tests: importing a page through Kumo and the icon set read about 4,800 module
 * files (4,749 icons), which took more than 10 s on the shared CI runner's network disk. The
 * bundles import React itself from node_modules, and react-dom is bundled once for components and
 * the server renderer alike, so there is one React.
 */
const UI_TEST_DEPENDENCIES = [
  "react",
  "react/jsx-runtime",
  "react-dom",
  "react-dom/server",
  "@cloudflare/kumo",
  "@phosphor-icons/react",
];

/**
 * Lets the Worker load the source files that `cloudflare.config.ts` also imports.
 *
 * The Cloudflare Vite plugin adds the config file and everything it imports to `server.fs.deny`,
 * so the dev server never serves configuration. Vite applies that list to the Worker's own module
 * loads too. `cloudflare.config.ts` imports `app-roles-binding.ts`, which imports `app-roles.ts`,
 * which imports `access.ts`: all three are also Worker code, so `vp run dev` died with "Failed to
 * load url .../access.ts ... Does the file exist?". This keeps the config file itself denied and
 * drops only the files it imports. Remove it when the plugin stops denying a config's imports.
 */
function workerMayLoadConfigImports(): Plugin {
  return {
    name: "secretcity:worker-may-load-config-imports",
    config(config) {
      const fs = config.server?.fs;
      if (!fs?.deny) return;
      // Edited in place: Vite merges plugin results by concatenating arrays, which cannot remove.
      const kept = fs.deny.filter((entry) => !isConfigImport(entry));
      fs.deny.splice(0, fs.deny.length, ...kept);
    },
  };
}

/** True for an absolute source path the plugin added, other than the config file itself. */
function isConfigImport(entry: string): boolean {
  return (
    entry.startsWith("/") &&
    /\.[cm]?[jt]sx?$/.test(entry) &&
    !entry.endsWith("/cloudflare.config.ts")
  );
}

export default defineConfig(({ mode }) => ({
  test: {
    // The dev-server test starts a Vite server; a busy machine needs 30 s. See docs/vite-plus.md, "Test timeouts".
    testTimeout: 30_000,
    hookTimeout: 30_000,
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
          cloudflare(),
          workerMayLoadConfigImports(),
        ],
}));
