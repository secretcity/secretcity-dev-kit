import { defineConfig } from "vite-plus";

// These tests build a fixture app and run git and node on it; a busy machine runs them four to five times slower than an idle one. See docs/vite-plus.md, "Test timeouts".
export default defineConfig({
  test: { testTimeout: 30_000, hookTimeout: 30_000 },
});
