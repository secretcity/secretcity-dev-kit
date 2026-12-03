# Agent instructions: secretcity-dev-kit

A baseline for web apps on Cloudflare Workers: React with Cloudflare's Kumo components, the secretcity.dev design system, Cloudflare Access sign-in checked by the Worker, a D1 user directory, and Alchemy for supporting resources. The [baseline](docs/baseline.md) is the contract every app keeps and the template app is the reference implementation. Build on the decisions already made; spend your effort on what makes the new app different.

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

Write `secretcity` in lowercase, one word, wherever people read it (UI text, docs, commits, pull request titles). Domains keep their form; code identifiers follow their language's case rules.

## Rules that never change

- The Worker trusts an identity only after verifying the Access JWT, and fails closed when `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` is empty.
- No secret goes in the repository, in `cloudflare.config.ts` or in a `VITE_*` variable (those are bundled into the browser). Values live in the ignored `.env` and in Worker secrets; the `manage-state-and-config` skill has the details.
- The Content Security Policy in `apps/web/public/_headers` allows only same-origin scripts, styles and fonts. Add a third-party origin only when the person asks for that integration.
- A person deploys: you run `vp run ready` and `vp run infra:plan`, and they run `vp run deploy` and type yes. You never merge, deploy or run anything against their Cloudflare account.
- Every change goes through a pull request and a verified Preview.

## A copy with its own overlay

If `AGENTS.overlay.md` exists, read it next: this copy is an overlay of the kit ([`docs/overlay.md`](docs/overlay.md)) and changes only the files `kit-overlay.json` lists. If `AGENTS.app.md` exists, read it too: it holds this app's own rules. Both add to the rules above and never weaken them.

## Start here

Load `new-app` to start from the kit. Run `vp run ready` before you hand back; its `baseline-check` names the rule, file:line and fix. Tell the person which checks ran and what you could not test. The app starts with one starter page; every pattern is in the kit's reference site (`apps/reference`, not carried into apps): copy from it with `use-pattern-pages`, and read the design system doc before your first UI change.

<!-- agents-index:begin (written by `vp run agents:generate`; do not edit by hand) -->

## Skills

Load the matching skill first; each has a done-check.

- [`add-page`](skills/add-page/SKILL.md): Adds a UI page or component to a web app
- [`add-resource`](skills/add-resource/SKILL.md): Adds a D1 database or table, R2 bucket
- [`align-app`](skills/align-app/SKILL.md): Brings an existing app or Worker onto a…
- [`assistant-panel`](skills/assistant-panel/SKILL.md): Connects an assistant to a kit app's…
- [`deploy`](skills/deploy/SKILL.md): Prepares and hands over a deploy of the…
- [`design-system-theme`](skills/design-system-theme/SKILL.md): Changes the kit's look at its source
- [`kumo-packaging`](skills/kumo-packaging/SKILL.md): How the kit's @secretcity/ui package wraps…
- [`manage-state-and-config`](skills/manage-state-and-config/SKILL.md): Handles where an app's state and…
- [`new-app`](skills/new-app/SKILL.md): Starts a new web app from the…
- [`new-service`](skills/new-service/SKILL.md): Creates a headless Worker such as an ingest…
- [`release-baseline`](skills/release-baseline/SKILL.md): Cuts a baseline release of the…
- [`ship-change`](skills/ship-change/SKILL.md): Takes a finished change from a branch
- [`ui-guidelines`](skills/ui-guidelines/SKILL.md): The rules every screen in a kit app follows
- [`use-pattern-pages`](skills/use-pattern-pages/SKILL.md): Finds the kit's pattern page nearest
- [`verify-preview`](skills/verify-preview/SKILL.md): Verifies a Worker Preview before review

## Docs

- [Architecture](docs/architecture.md): How an app is put together and who owns each…
- [The assistant panel](docs/assistant.md): The bolt-on assistant panel and how
- [The secretcity baseline](docs/baseline.md): The contract every app keeps, rule by rule
- [Delivery: state, config, previews and promotion](docs/delivery.md): How a change is built, previewed and promoted
- [Design system](docs/design-system.md): Colour, type, spacing and the tokens behind…
- [First deploy](docs/first-deploy.md): Stand up the app on your own Cloudflare…
- [How changes are made](docs/how-we-work.md): How changes reach the kit: branches, checks
- [Kumo integration](docs/kumo.md): How the kit wraps Cloudflare's Kumo components
- [A copy of the kit with its own overlay](docs/overlay.md): A team's own kit: a copy that only adds files
- [State](docs/state.md): Where Alchemy records what it made
- [Troubleshooting, costs and upgrades](docs/troubleshooting.md): Symptoms, what they mean, costs and upgrades
- [Keeping an app upgradable](docs/upgrades.md): What an app owns, and the extension points

<!-- agents-index:end -->

## Generated files

Regenerate these; edits to the outputs are overwritten and `vp run ready` fails if they drift.

| Change                        | Edit                                           | Then run                 |
| ----------------------------- | ---------------------------------------------- | ------------------------ |
| Colours, type, spacing        | `packages/ui/themes/<brand.theme>/tokens.json` | `vp run tokens:generate` |
| App name, tile letter, family | `service.yaml` `brand`                         | `vp run brand:generate`  |
| Worker bindings or vars       | `apps/web/cloudflare.config.ts`                | `vp run cf:types`        |
| Docs and skills index         | `docs/*.md`, `skills/*/SKILL.md`               | `vp run agents:generate` |

# Using Vite+, the Unified Toolchain for the Web

This project uses Vite+, a unified toolchain built on Vite, Rolldown, Vitest, tsdown, Oxlint, Oxfmt and Vite Task, run through the global `vp` CLI. Vite+ is distinct from Vite: `vp dev` and `vp build` invoke Vite. Run `vp help` for the commands, and `vp check` and `vp test` to format, lint, type check and test.

Docs are local at `node_modules/vite-plus/docs` or online at https://viteplus.dev/guide/.

## Built-in Commands vs Scripts

`vp <name>` runs a built-in command; `vp run <name>` runs a `package.json` script or `vite.config.ts` task. Scripts cannot overwrite built-ins, so `vp dev` and `vp run dev` may differ: run `vp run <name>` when the project defines that script or task.

## Running Scripts

Run TypeScript and JavaScript files with `vpx <file>`, for example `vpx ./scripts/seed.ts --dry-run`. It handles enums, decorators, JSX, and tsconfig `paths`, so do not add `tsx` or `ts-node` to run scripts. `vpx --watch <file>` reruns the file when a file it uses changes, in place of `tsx watch`. `vp node <file>` runs plain Node.js.

<!--VITE PLUS END-->
