import { defineConfig } from "vite-plus";

export default defineConfig({
  test: {
    // Several suites run the stack in a child Node process, a Vite build or a type check; with the
    // other packages' tests running beside them that can take longer than the default five seconds.
    testTimeout: 60_000,
  },
});
