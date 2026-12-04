import { defineConfig } from "vite-plus";

export default defineConfig({
  run: {
    tasks: {
      // The integration test builds whole apps under os.tmpdir(). Cached tasks run in a clean
      // environment, so TMPDIR is passed through: CI points it at the runner's local disk because
      // the runners' /tmp is a 2 GiB tmpfs that a generated app's install fills.
      test: { command: "vp test run", cache: { untrackedEnv: ["TMPDIR"] } },
    },
  },
  test: {
    // The integration test installs and builds a whole app; it sets its own 300 s. See docs/vite-plus.md, "Test timeouts".
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // template/ is a copy of the kit's template app; its own tests run in the app, not here.
    include: ["src/**/*.test.ts"],
    exclude: ["template/**", "node_modules/**"],
  },
});
