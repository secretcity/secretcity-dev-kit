import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";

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
 * No Cloudflare plugin is listed here on purpose. The Worker is declared in alchemy.run.ts, and
 * Alchemy adds its own Cloudflare plugin to every build and dev server it starts (`alchemy dev`,
 * `alchemy plan`, `alchemy deploy`), so the Worker's bindings come from the stack. A plain
 * `vp build` (vp run build) therefore builds the browser assets only.
 */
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
        ],
}));
