import { defineConfig } from "vite-plus";

// These tests start a headless browser, which takes seconds on a busy machine. See docs/vite-plus.md, "Test timeouts".
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
});
