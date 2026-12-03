import { defineConfig } from "vite-plus";

// Reading the stack starts a child Node process for each evaluation, so these tests are slower than
// pure unit tests: a busy machine can take far longer than five seconds. See docs/vite-plus.md, "Test timeouts".
export default defineConfig({
  test: { testTimeout: 60_000, hookTimeout: 60_000 },
});
