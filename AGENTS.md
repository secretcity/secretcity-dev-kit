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

Load `new-app` to start from the kit. Run `vp run ready` before you hand back; its `baseline-check` names the rule, file:line and fix. Tell the person which checks ran and what you could not test. The app starts with one starter page. Eight copy-ready recipes are in [`docs/ui-patterns.md`](docs/ui-patterns.md), and every pattern is on the kit's reference site, https://kit.secretcity.dev (an app made from the kit does not carry its source): find the nearest with `use-pattern-pages`. Read [`docs/design-system.md`](docs/design-system.md) before your first UI change.

<!-- agents-index:begin (written by `vp run agents:generate`; do not edit by hand) -->

## Skills

Load the matching skill first; each has a done-check.

- [`add-page`](skills/add-page/SKILL.md): Add a screen, form, table or chart
- [`add-resource`](skills/add-resource/SKILL.md): Add a D1 table, R2, KV or Queue
- [`align-app`](skills/align-app/SKILL.md): Bring a running app onto a release
- [`assistant-panel`](skills/assistant-panel/SKILL.md): Connect an assistant to the panel
- [`deploy`](skills/deploy/SKILL.md): Hand a deploy to the person
- [`design-system-theme`](skills/design-system-theme/SKILL.md): Tokens, app name, tile, rebrand
- [`kumo-packaging`](skills/kumo-packaging/SKILL.md): Wrap or upgrade Kumo components
- [`manage-state-and-config`](skills/manage-state-and-config/SKILL.md): State, stages, migrations, secrets
- [`new-app`](skills/new-app/SKILL.md): Start a web app from the kit
- [`new-service`](skills/new-service/SKILL.md): Start a headless Worker
- [`release-baseline`](skills/release-baseline/SKILL.md): Cut a kit release (maintainers)
- [`ship-change`](skills/ship-change/SKILL.md): Pull request and verified Preview
- [`ui-guidelines`](skills/ui-guidelines/SKILL.md): Colour, badges, icons, names, voice
- [`use-pattern-pages`](skills/use-pattern-pages/SKILL.md): Draw any screen from a pattern page
- [`verify-preview`](skills/verify-preview/SKILL.md): Prove a Preview works

## Docs

- [Architecture](docs/architecture.md): How an app fits together; who owns what
- [The assistant panel](docs/assistant.md): The assistant panel and its setup
- [The secretcity baseline](docs/baseline.md): The contract every app keeps
- [Delivery: state, config, previews and promotion](docs/delivery.md): Build, preview and promote a change
- [Design system](docs/design-system.md): Colour, type, spacing and tokens
- [First deploy](docs/first-deploy.md): Stand the app up on your Cloudflare
- [How changes are made](docs/how-we-work.md): How changes reach the kit
- [Kumo integration](docs/kumo.md): How the kit wraps Kumo components
- [A copy of the kit with its own overlay](docs/overlay.md): A team's own kit that only adds files
- [State](docs/state.md): Where Alchemy keeps state, and backups
- [Troubleshooting, costs and upgrades](docs/troubleshooting.md): Symptoms, costs and upgrades
- [UI patterns](docs/ui-patterns.md): Eight recipes for the screens an app…
- [Keeping an app upgradable](docs/upgrades.md): What an app owns; extension points
- [Vite+, the toolchain](docs/vite-plus.md): The vp commands and scripts

<!-- agents-index:end -->

## Generated files

Regenerate these; edits to the outputs are overwritten and `vp run ready` fails if they drift.

| Change                        | Edit                                           | Then run                 |
| ----------------------------- | ---------------------------------------------- | ------------------------ |
| Colours, type, spacing        | `packages/ui/themes/<brand.theme>/tokens.json` | `vp run tokens:generate` |
| App name, tile letter, family | `service.yaml` `brand`                         | `vp run brand:generate`  |
| Worker bindings or vars       | `apps/web/cloudflare.config.ts`                | `vp run cf:types`        |
| Docs and skills index         | `docs/*.md`, `skills/*/SKILL.md`               | `vp run agents:generate` |

## Toolchain

This project uses Vite+: the global `vp` CLI runs install, check, test and build. `vp check` and `vp test` format, lint, type check and test; `vp run <name>` runs a script or task. The rest is in [`docs/vite-plus.md`](docs/vite-plus.md).
