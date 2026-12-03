# Agent instructions: secretcity-dev-kit

A baseline for web apps on Cloudflare Workers: React with Cloudflare's Kumo components, the secretcity.dev design system, Cloudflare Access sign-in checked by the Worker, a D1 user directory, and Alchemy, which owns the Worker and everything it binds (`alchemy.run.ts`; your own resources go in `infra/app.ts`). The [baseline](docs/baseline.md) is the contract every app keeps and the template app is the reference implementation. Build on the decisions already made; spend your effort on what makes the new app different.

<!-- kit-rule:stay-upgradable:begin -->

## Stay upgradable

This app takes future releases of the secretcity dev kit. Keep it that way:

- Change only the files this app owns: `kit-app.json` lists them in `paths`. Every other file is the kit's.
- Where you need different behaviour, set an option the kit already has, or use an extension point; `docs/upgrades.md` lists both. If neither exists, say so and propose the option for the kit. Do not edit the kit file.
- Run `vp run ready`. Its `kit:upstream-check` fails when a kit file is edited.
- A change that would stop the app taking kit releases is a breaking change. Make it only when the person expressly approves it and agrees that the app becomes a standalone repository with no further direct update support from the kit. Then run `vp run kit:detach` with their approval. Never detach on your own judgement, and never to make a check pass.

This rule stays until the person removes it. Only the person can: `vp run kit:remove-rule` records their name and the date, and the app keeps taking kit releases. Never remove this block or widen what the app owns to make a check pass.
<!-- kit-rule:stay-upgradable:end -->

## Name

Write `secretcity` in lowercase, one word, wherever people read it: UI text, titles, branding, docs, metadata, commits and pull request titles. Domains keep their form. Code identifiers follow their language's case rules.

## Rules that never change

- The Worker trusts an identity only after verifying the Access JWT, and fails closed when `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty.
- No secret goes in the repository, in `alchemy.run.ts` or `infra/app.ts` as plain text, or in a `VITE_*` variable (those are bundled into the browser). Values live in the ignored `.env` and in Worker secrets; the `manage-state-and-config` skill has the details.
- The Content Security Policy in `apps/web/public/_headers` allows only same-origin scripts, styles and fonts. Add a third-party origin only when the person asks for that integration.
- A person deploys: you run `vp run ready` and `vp run infra:plan`, and they run `vp run deploy` and type yes. You never merge, deploy or run anything against their Cloudflare account.
- Every change goes through a pull request and a verified Preview.

## A copy with its own overlay

If `AGENTS.overlay.md` exists at the root, read it next: this copy is an overlay of the kit ([`docs/overlay.md`](docs/overlay.md)) and that file holds its own rules. They add to the rules above and never weaken them. In an overlay, change only the files `kit-overlay.json` lists; a change to any other file is made in the kit and arrives with its next release.

If `AGENTS.app.md` exists at the root, read it too: it holds this app's own rules for agents. They add to the rules above and never weaken them.

## Start here

Load `new-app` to start from the kit. Run `vp run ready` before you hand back; its `baseline-check` names the rule, file:line and fix. Tell the person which checks ran and what you could not test.

## Skills

Load the matching skill before you start; each has a done-check. Claude Code finds them through `.claude/skills`; other agents read `skills/` directly.

| Skill                                                                | Load it to                              |
| -------------------------------------------------------------------- | --------------------------------------- |
| [`new-app`](skills/new-app/SKILL.md)                                 | Start a web app from the kit            |
| [`new-service`](skills/new-service/SKILL.md)                         | Start a headless Worker                 |
| [`add-page`](skills/add-page/SKILL.md)                               | Add a screen, form, table or chart      |
| [`use-pattern-pages`](skills/use-pattern-pages/SKILL.md)             | Draw any screen: copy a pattern page    |
| [`ui-guidelines`](skills/ui-guidelines/SKILL.md)                     | Colour, badges, icons, names, voice     |
| [`kumo-packaging`](skills/kumo-packaging/SKILL.md)                   | Kumo looks off-brand, or upgrade Kumo   |
| [`design-system-theme`](skills/design-system-theme/SKILL.md)         | Tokens, app name, tile, rebrand         |
| [`assistant-panel`](skills/assistant-panel/SKILL.md)                 | Connect an assistant to the panel       |
| [`add-resource`](skills/add-resource/SKILL.md)                       | Add a D1 table, R2, KV or Queue         |
| [`manage-state-and-config`](skills/manage-state-and-config/SKILL.md) | State, stages, migrations, secrets      |
| [`deploy`](skills/deploy/SKILL.md)                                   | Hand a deploy to the person             |
| [`ship-change`](skills/ship-change/SKILL.md)                         | Pull request and verified Preview       |
| [`verify-preview`](skills/verify-preview/SKILL.md)                   | Prove a Preview works                   |
| [`align-app`](skills/align-app/SKILL.md)                             | Bring a running app onto a release      |
| [`release-baseline`](skills/release-baseline/SKILL.md)               | Maintainer, optional: cut a kit release |

Read [`docs/design-system.md`](docs/design-system.md) before your first UI change. The app starts with one starter page. Every pattern lives in the kit's reference site (`apps/reference`, a static site with sample data; an app made from the kit does not carry it): copy from it with `use-pattern-pages`.

## Generated files

Regenerate these; edits to the outputs are overwritten and `vp run ready` fails if they drift.

| Change                        | Edit                                             | Then run                                  |
| ----------------------------- | ------------------------------------------------ | ----------------------------------------- |
| Colours, type, spacing        | `packages/ui/themes/<brand.theme>/tokens.json`   | `vp run tokens:generate`                  |
| App name, tile letter, family | `service.yaml` `brand`                           | `vp run brand:generate`                   |
| Worker bindings or vars       | `alchemy.run.ts` (kit) or `infra/app.ts` (yours) | nothing: `Env` is inferred from the stack |

# Using Vite+, the Unified Toolchain for the Web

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

<!--VITE PLUS END-->
