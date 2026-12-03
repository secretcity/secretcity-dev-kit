import { defineConfig } from "vite-plus";

// Several suites build a fixture app, run the stack in a child Node process, a Vite build or a type check,
// and run git and node on the result; a busy machine runs them four to five times slower than an idle one.
// See docs/vite-plus.md, "Test timeouts".
export default defineConfig({
  test: { testTimeout: 60_000, hookTimeout: 60_000 },
});
