import { defineConfig } from "vite-plus";

// Several tests here start a Node process (a stack evaluation) or copy a repository, which takes
// longer than the default five seconds on a shared runner.
export default defineConfig({ test: { testTimeout: 30_000 } });
