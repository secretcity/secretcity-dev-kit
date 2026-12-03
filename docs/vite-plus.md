# Vite+, the toolchain

<!-- summary: The vp commands and scripts -->

This project is using Vite+, a unified toolchain built on top of Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt, and Vite Task. Vite+ wraps runtime management, package management, and frontend tooling in a single global CLI called `vp`. Vite+ is distinct from Vite, and it invokes Vite through `vp dev` and `vp build`. Run `vp help` to print a list of commands and `vp <command> --help` for information about a specific command.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command. `vp run <name>` runs a `package.json` script or a `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may do different things. Check `package.json` and `vite.config.ts` first, and run `vp run <name>` when the project defines a script or task with that name.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

## Tool Versions

Run `vp toolchain` to show versions and relationships in the active Vite+
release. Add a tool name to select part of the graph. For example, run
`vp toolchain vite`. Use `--global` to ignore the local `vite-plus` package. Use
`vp why <package>` to show the package-manager dependency graph.

## Review Checklist

- [ ] Run `vp install` after pulling remote changes and before getting started.
- [ ] Run `vp check` and `vp test` to format, lint, type check and test changes.
- [ ] Check if there are `vite.config.ts` tasks or `package.json` scripts necessary for validation, run via `vp run <script>`.
- [ ] If setup, runtime, or package-manager behavior looks wrong, run `vp env doctor` and include its output when asking for help.

## Test timeouts

Vitest stops a test after 5 s by default. On a busy machine (a shared CI runner, or a laptop running several agents) a test that runs git, node or a dev server takes four to five times longer than on an idle one, and `vp run ready` then fails on a different file each time. Every package that has tests sets `testTimeout` and `hookTimeout` in its own `vite.config.ts` (a package's config is not merged with the root one):

| Value | Packages                                                     | Why                                                                                                                                                                 |
| ----- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 60 s  | `tooling/kit`, `packages/baseline-check`                     | They run the Alchemy stack in a child Node process, build a fixture app or run a Vite build or type check, and a busy machine runs those four to five times slower. |
| 30 s  | `apps/web`, `packages/preview-verify`, `packages/create-app` | They start processes: git, node, a dev server or a headless browser. The slowest test measured 6.8 s with the machine busy, so 30 s is four times that.             |
| 15 s  | `apps/reference`, `packages/ui`                              | They render pages through Kumo, which loads thousands of modules on first use.                                                                                      |
| 10 s  | `packages/app-worker`, `tooling/*` other than `tooling/kit`  | Pure unit tests that start nothing. A hang here fails in ten seconds.                                                                                               |

A value is large enough that load alone never trips it and small enough that a hung test fails in under a minute. Do not raise one test's limit to hide a slow test: first look for what it does per test (a fresh copy of the tree, an install, a `git add -A`) and share it across the file. A test that really needs longer, such as the `create-app` build, passes its own timeout as the last argument.
