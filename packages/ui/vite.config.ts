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

export default defineConfig({
  test: {
    // Rendering a page through Kumo loads thousands of modules on first use. See docs/vite-plus.md, "Test timeouts".
    testTimeout: 15_000,
    hookTimeout: 15_000,
    server: { deps: { inline: UI_TEST_DEPENDENCIES } },
    deps: { optimizer: { ssr: { enabled: true, include: UI_TEST_DEPENDENCIES } } },
  },
});
