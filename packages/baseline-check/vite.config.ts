import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    // Reading the stack starts a child Node process for each evaluation, which a busy CI runner
    // can take longer than the default five seconds to do.
    testTimeout: 60_000,
  },
});
