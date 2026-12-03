import { defineConfig } from "vite-plus";

// Pure unit tests over fixture files: nothing here starts a process, so a hang fails in ten seconds. See docs/vite-plus.md, "Test timeouts".
export default defineConfig({
  test: { testTimeout: 10_000, hookTimeout: 10_000 },
});
