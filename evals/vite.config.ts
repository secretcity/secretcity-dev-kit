import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    // The tests copy the kit once (about a minute), then grade every task on its own clone.
    testTimeout: 600_000,
    hookTimeout: 600_000,
    // One copy per file is enough; the files must not copy the kit in parallel.
    fileParallelism: false,
  },
});
