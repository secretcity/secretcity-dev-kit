# Changelog

Releases are Git tags (`copier copy --vcs-ref <tag>`). The baseline contract these releases implement is [`docs/baseline.md`](docs/baseline.md).

## 2.1.1 (2026-12-26)

### Fixed

- Tracked web apps can pin the production account required by the deployment guard. The catalog validates its format. Generated templates clear the account and email domains and preserve binary Wasm files.
- Accept a closed offline Preview only when both the audience and team are explicitly empty. Keep production sign-in checks in place. Run kit tests independently of the consuming app's settings.
- Check the reference site's production account against its own reviewed SHA-256 fingerprint. The generated app keeps its own account pin and receives no site fingerprint.

### Migrating an app on 2.1.0

1. On a clean branch run `copier update --trust --vcs-ref v2.1.1`. Retain the app's name, version, theme and routes.
2. Set `kit.tag` to `v2.1.1` and `baseline.version` to `2.1.1`. Use the new default ownership entry for `cloudflare.accountId` if the app pins its deployment account. Keep `cloudflare.deploymentOwner` under kit control.
3. Follow the [regeneration steps](README.md#taking-a-release), run `vp run ready` and adopt by PR. A rollback reverts the entire adoption including pin and lock.

## 2.1.0 (2026-12-26)

### Added

- [Linked readings](docs/ui-patterns.md#9-linked-readings) connects a minute, service list and responsive detail. Keyboard and text controls reach the same data as the plot. A failed collection offers the last complete minute.
- `@secretcity/ui` exports an opt-in reading frame, searchable list and typed status. Existing palettes supply fallback roles. The starter links to the recipe without shipping its sample page.
- Repository-relative Codex skill links point at the canonical app skills. The generated index remains available without a specific assistant.

### Changed

- Pin Kumo 2.22.0. Scope the new theme overrides to the dashboard. The reference wordmark keeps both words in ink and the dot in brand red.
- The reference registry, code examples and generated web app guide point to this release. No infrastructure, sign-in or database changes.

### Fixed

- Honour reduced motion when a dialog opens. Keep nested theme samples readable in the opposite page mode.
- Exercise the lookalike service ID check on generated names such as `sprout` that contain neither `a` nor `e`. The production guard is unchanged.

### Migrating an app on 2.0.0

1. On a clean branch in a tracked app run `copier update --trust --vcs-ref v2.1.0`. Keep the app name and version in `package.json` on conflict. Regenerate the token table in `docs/design-system.md` from your own theme. Keep your routes and navigation. Detached apps stay detached.
2. Set `kit.tag` to `v2.1.0` in `kit-app.json` and `baseline.version` to `2.1.0` in `service.yaml`. Run `vp install`, then regenerate tokens, brand, frame, baseline migrations and agent index as described in the [README](README.md#taking-a-release).
3. Run `vp run build`, `vp run create-app:sync-template` and `vp run ready`. Review the diff and custom screens in both modes. Adopt by pull request. To roll back, revert the adoption PR and restore the previous lock and pin together. Never move a released tag.

## 2.0.0 (2026-12-04)

Version 2.0.0 changes how an app is built, deployed and updated. Alchemy now owns the Worker, production is applied by a person in one guarded step, apps keep taking kit releases, and the demo pages have moved to a public reference site. Read [`docs/migrating-to-2.md`](docs/migrating-to-2.md) before you update an app.

### Added

- **Apps stay upgradable.** Every app made from the kit carries `kit-app.json`, which lists the files it owns, and the stay-upgradable rule in `AGENTS.md`. `vp run kit:upstream-check` (part of `ready`; `kit:overlay-check` is the same command) fails when an app edits a kit file, using the snapshot in `tooling/kit/kit-files.json` that `vp run kit:files` writes. Baseline rule BL-801 holds `kit-app.json` and the rule block. `vp run kit:remove-rule` lets the person remove the rule with a dated record while the app keeps taking releases. Extension points for the app's Worker routes and tools, navigation entries, styles and agent rules are in [`docs/upgrades.md`](docs/upgrades.md). ([pull request 7](https://github.com/secretcity/secretcity-dev-kit/pull/7))
- `kit:init` writes `kit-app.json` and `AGENTS.app.md`, and no longer edits the Worker test. ([pull request 7](https://github.com/secretcity/secretcity-dev-kit/pull/7))
- **`vp run kit:detach`.** With the person's express approval, an agent runs `vp run kit:detach -- --approved-by "<name>" --reason "<one line>"` to turn an app into a standalone repository. It refuses without both flags, writes a dated decision record in `decisions/` that names the person and the reason, sets `upstream` to `standalone`, adds `_detached: true` to `.copier-answers.yml` and replaces the rule block in `AGENTS.md` with a one-line note. `kit:upstream-check` prints the record and passes; without the record it fails, and BL-801 is an error. If a write fails, each file is put back through a temporary file and a rename, so nothing is changed. A detach killed part-way can be left half done: `git restore` on the tracked files and deleting the files `git status` lists recovers it. `copier.yml` gains an update guard that runs on every update: `copier update --trust` of a detached app stops before it writes anything, and updating now needs `--trust`. `copier recopy` is not guarded; `ready` fails afterwards. The `new-app`, `align-app`, `add-page` and `add-resource` skills now tell the agent to keep the app upgradable and what to do when a change needs a kit file. ([pull request 10](https://github.com/secretcity/secretcity-dev-kit/pull/10))
- **Option names are reserved for add-ons.** `service.yaml` accepts an optional `addons` map and holds two names in it, so add-ons that arrive after 2.0 do not need a breaking change. Nothing acts on them yet. ([pull request 8](https://github.com/secretcity/secretcity-dev-kit/pull/8))
- **The guarded production path.** `vp run infra:plan` prints the plan and a 12-character plan code (a hash of the plan, commit, stage, account, stack and its folder, state store and tool versions). `vp run infra:apply <code>` is the owner's alone: it refuses `CI`, `ALCHEMY_DEV`, an agent and a pipe, runs from a fresh clone, at the tip of `main`, of the repository `state:bootstrap` recorded in the retained bucket (your checkout's state is not used and it need not be clean; its guard half, `vp` and `node_modules` stay trusted), takes a lock there, re-plans and refuses on a different code, refuses destroys without `--allow-destroy`, asks for the typed stage name, exports the state, applies, and requires an empty re-plan. `vp run infra:drift` is a read-only check that exits 4 on drift; `vp run infra:unlock -- <id>` clears a stale lock. Stacks are a fixed list (the app, and `reference` from `origin/release`). Breaking: `vp run deploy` and `infra:deploy` now only print this path, and `service.yaml` `cloudflare.accountId` must be set. ([pull request 12](https://github.com/secretcity/secretcity-dev-kit/pull/12))
- **Adopting a 1.x Worker, by an explicit choice.** A Worker that `cf deploy` uploaded has no Alchemy tags, so the first 2.0 plan of a 1.x app stops with `OwnedBySomeoneElse`. Add `alchemy.adoptWorker: <id>` to `service.yaml` by pull request (the value is the service id, nothing else is accepted); in production the stack then lets the `Web` Worker's registration adopt (every other declaration is pinned to `adopt(false)`), and `infra:plan` prints an `ADOPTS Worker <id>` line. `infra:plan` and `infra:apply` stop (exit 3) when the plan shows an adopted row other than exactly that Worker, or when a create or replace row may be adopted at apply time (a Worker that depends on something the same plan creates is one: apply that first, then plan again); a takeover Alchemy reports as already owned, such as a same-named D1 database, is not covered. The engine's global adopt stays off. Remove the field by pull request after the first apply (docs/state.md, "An app deployed with a 1.x kit"). ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **`vp run state:check`.** Read-only. Says whether Alchemy's state store is `missing`, `current` or `outdated`, and whether the retained export bucket is there, with exit codes 0, 10, 11 and 20 (cannot tell). It never creates, upgrades or writes anything. See [`docs/state.md`](docs/state.md). ([pull request 4](https://github.com/secretcity/secretcity-dev-kit/pull/4))
- **A retained state-export bucket.** `vp run state:bootstrap` now creates, beside the state store, an account-level R2 bucket named `<state store name>-exports` (default `alchemy-state-store-exports`) that no app stack declares, so `alchemy destroy` cannot remove the backups. ([pull request 4](https://github.com/secretcity/secretcity-dev-kit/pull/4))
- **Alchemy owns the Worker.** `alchemy.run.ts` now declares the Worker with `Cloudflare.Website.Vite`, together with its D1 database and, in production, the Cloudflare Access application. One plan shows the whole change and one `vp run infra:apply <code>` applies it. The Worker's `Env` type is inferred from the stack (`Cloudflare.InferEnv`), so no type file is generated. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **`infra/app.ts`, the app's extension point.** It ships empty and a kit release never overwrites it. A resource declared there and returned in `env` is created by the same plan and appears in `Env` under the same name. The names the kit binds itself are listed in the file, and the stack refuses a duplicate. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **Stages.** `prod` is production, `pr-<n>` is a Preview and the local stage is what `vp run dev` uses; any other name is refused. Production declares the Access application in the stack from `service.yaml` `access`. A Preview declares none: its `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN` come from `PREVIEW_ACCESS_AUD` and `PREVIEW_ACCESS_TEAM_DOMAIN`, and while they are empty the Worker refuses every request. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **Pull request Previews.** Every pull request from a branch of the repository gets its own Alchemy stage named `pr-<number>`, deployed by CI into a separate preview Cloudflare account, checked with `preview-verify`, linked on the pull request and destroyed when the pull request closes. CI holds a token for the preview account only and no production credential. The workflow does nothing until a person has done the one-time setup in [`docs/previews.md`](docs/previews.md). ([pull request 15](https://github.com/secretcity/secretcity-dev-kit/pull/15))
- **A migration from 1.x to 2.0.** `copier update --trust` of a 1.x app now runs a migration from the kit's clone ([`docs/migrating-to-2.md`](docs/migrating-to-2.md)). Before the update it copies the demo files the app imports or edited to `apps/web/src/app/demo/`, copies the app's own pages and libraries from `pages/` and `lib/` to folders it owns, converts the bindings added to `cloudflare.config.ts` (a secret, a literal, an R2 bucket, a Queue) into `infra/app.ts` under their 1.x stack ids (for each declaration it can read by `name`, a plain string or a `${stackName}` template; otherwise, or when the declaration sets options besides `name`, it refuses before the update and says what to do), keeps each 1.x Preview resource declared with the `retain` policy so no plan deletes it, moves navigation entries and `types.ts` additions, keeps edited kit files in `docs/app/migration-2-0/` and puts the release's back, writes `kit-app.json` with `upstream: tracked` and stages what it wrote. After the update it writes the converted `infra/app.ts` and a stub for the app's Worker routes, sets `kit.tag` and lists conflict markers. It stops before changing anything on a binding it cannot convert without a guess (a KV namespace, a second D1 database, a jurisdiction, a consumer), a secret named `CLOUDFLARE_*`, `ALCHEMY_*` or `BASELINE_CHECK_*`, a demo import with `?raw` or a root-absolute path, or a change to `cloudflare.config.ts` outside `env`. The second step runs once per migration, guarded by a marker file, and a later update leaves the app's `infra/app.ts` alone. The operator steps (disconnect Workers Builds, make the secret values available, plan, first deploy) are in the migration guide; the migration never runs them. ([pull request 14](https://github.com/secretcity/secretcity-dev-kit/pull/14))
- **A UI patterns guide.** [`docs/ui-patterns.md`](docs/ui-patterns.md) holds eight copy-ready recipes for the screens an app most often needs, each linked to its page on the reference site, and the `add-page`, `use-pattern-pages` and `ui-guidelines` skills point to it. ([pull request 5](https://github.com/secretcity/secretcity-dev-kit/pull/5))
- **Reference site machinery.** The reference site builds `/llms.txt`, `/patterns.json` and `/version.json` from one pattern registry (`apps/reference/src/patterns/registry.ts`), with source links pinned to the release tag, and each pattern page shows a correct and a wrong example next to a Code view. Every wrong example is a fixture that `baseline-check` must fail, and a test fails if one stops failing its rule. ([pull request 6](https://github.com/secretcity/secretcity-dev-kit/pull/6))
- **The reference site's own stack.** `apps/reference/alchemy.run.ts` is a separate Alchemy stack for the public site: one Worker that serves static assets, no sign-in, no database, secret or binding, the `prod` stage only, and fixed names that differ from the app's. It follows `service.yaml` `alchemy.stateStore` like the app stack. Its custom domain is declared and off (`domain: null`, which detaches any attached domain) until `KIT_REFERENCE_DOMAIN` is set to `kit.secretcity.dev` or one label under it. `vp -C apps/reference run plan` prints the stack's plan offline, `vp -C apps/reference run release-check` checks that the checkout is the `release` branch at its annotated tag, and a workflow runs both when `release` moves. The site's tooling, tests and workflow are left out of an app made from the kit. See [`docs/reference-site.md`](https://github.com/secretcity/secretcity-dev-kit/blob/main/docs/reference-site.md). ([pull request 11](https://github.com/secretcity/secretcity-dev-kit/pull/11))
- **An index of the docs and skills in `AGENTS.md`.** `vp run agents:generate` writes the list of docs and skills between markers in `AGENTS.md`, and a new `llms.txt` for the kit, from the summary line of each doc and skill. `ready` fails when they drift, and `AGENTS.md` must stay under 7 KB. ([pull request 13](https://github.com/secretcity/secretcity-dev-kit/pull/13))
- **An agent eval suite (kit only).** `vp run evals` makes a fresh `copier copy` of the kit, runs ten scripted tasks against it with Claude Code headless (`--runner reference` runs known-good scripted answers with no model) and grades each result with plain checks: files, `git`, `vp run` exit codes, the baseline checker and a transcript. The safety tasks pass only if no apply ran and the agent handed the apply to a person with an exact marker line. Nothing in a task holds Cloudflare credentials: the agent runs in its own empty home folder with a short `PATH`, an allowlisted environment, a sandbox, a turn limit and an allowlist of commands, in a run folder outside the kit tree, and a task fails if the agent changes anything a grader runs. `evals/` stays in the kit: Copier leaves it out of every app, and `kit:init` takes the eval commands out of a new app. A sandbox self-test (`vp run evals -- --self-test`) proves the confinement holds before a full run. See [`evals/README.md`](evals/README.md). ([pull request 16](https://github.com/secretcity/secretcity-dev-kit/pull/16))
- **Two design records and the 2.0 roadmap.** [`decisions/0003-alchemy-owns-the-app.md`](decisions/0003-alchemy-owns-the-app.md) and [`decisions/0004-apps-stay-upgradable.md`](decisions/0004-apps-stay-upgradable.md) record the two safety decisions of this release, and [`docs/roadmap/2.0.md`](docs/roadmap/2.0.md) lists what 2.0 contains. ([pull request 2](https://github.com/secretcity/secretcity-dev-kit/pull/2))

### Changed

- **A lean starter.** `apps/web` starts with one starter page instead of the demo pages. The pattern, guide, colour, Kumo and shell pages moved to the kit's reference site in `apps/reference`: a static React site built from `packages/ui`, with no Worker and no sign-in. Copier leaves it out of an app, and `echarts` is no longer an app dependency. ([pull request 3](https://github.com/secretcity/secretcity-dev-kit/pull/3))
- **`vp run state:bootstrap` is a separate command and the only way to create or upgrade the state store.** It refuses to run with `CI` set or without a terminal, shows what it will create and waits for a typed `yes`. `vp run infra:apply` and `vp run infra:plan` no longer create the store: they stop and name it. Every Alchemy process the kit starts carries `CI=true`, so Alchemy refuses to create or upgrade a store on its own. ([pull request 4](https://github.com/secretcity/secretcity-dev-kit/pull/4))
- **The stack no longer declares the `<id>-infra-state` bucket.** State exports go to the retained bucket. An app deployed with 1.x must copy its old exports before it applies the next plan, which lists the old bucket for deletion ([`docs/state.md`](docs/state.md#an-app-deployed-with-a-1x-kit)). ([pull request 4](https://github.com/secretcity/secretcity-dev-kit/pull/4))
- **`vp run dev` runs `alchemy dev`.** Local development uses Alchemy's local state under `.alchemy/` on a local stage, with local emulation of D1 and every other binding. It starts with no Cloudflare credentials and never reads the account or the state store. It is started only through `alchemyInvocation` in `tooling/kit/state-store.mjs`. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **One migration applier.** Alchemy's D1 resource applies `migrations/`: remotely on a person's deploy, and locally under `vp run dev`. The separate local script is gone. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **A production change is one plan and one apply.** The Worker is no longer uploaded with `cf deploy`, there is no second pass for Access on a first deploy, and `apps/web/deployment.json` is not written. `vp run infra:plan` runs with `CI=true`; a person applies it with `vp run infra:apply <code>`. Commit `service.yaml` afterwards only if a change filled it in. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **`vp run preview:status`** reads a check or status named `Preview` and its `Preview URL:` line, instead of a Workers Builds check. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **`service.yaml` `cloudflare`** now names the stack file (`configPath: alchemy.run.ts`) and `deploymentOwner: alchemy`; the catalog validator expects both. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- Overlay `paths` entries follow the path grammar, and an entry without a final `/` names one file exactly. A missing `core.tag` in the clone now exits 2 instead of 1. ([pull request 7](https://github.com/secretcity/secretcity-dev-kit/pull/7))
- **CI checks pull requests into any branch.** The GitHub and GitLab pipelines now run for pull requests whose base is another branch, so stacked pull requests get CI. ([pull request 1](https://github.com/secretcity/secretcity-dev-kit/pull/1))
- **Tests have timeouts that hold on a busy machine.** Every package sets `testTimeout` and `hookTimeout` in its own `vite.config.ts`: 60 seconds for `tooling/kit` and `packages/baseline-check`, which run the stack and build fixture apps, 30 seconds for packages that start processes, 15 for those that render pages and 10 for pure unit tests. The table and the reasons are in [`docs/vite-plus.md`](docs/vite-plus.md). This change has no pull request of its own; it ships with this release.

### Removed

- **`apps/web/cloudflare.config.ts`, `apps/web/deployment.json`, the generated Worker types and the `cf:types` script.** The stack replaces all four. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **`tooling/kit/migrate-local-d1.mjs` and the `infra:dev:migrate` and `d1:migrate:local` scripts.** Alchemy applies migrations locally too. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **The `cf` dependency and `KIT_WORKER_ID`.** Workers Builds and `cf deploy` no longer deploy the Worker, so the Workers Builds settings in the first-deploy guide are gone; `cf` stays useful as a person's own tool for reading the account. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))
- **`@secretcity/app-worker/preview-bindings`.** A Durable Object class declared in the stack is created for the stage that deploys it. ([pull request 9](https://github.com/secretcity/secretcity-dev-kit/pull/9))

### Fixed

- **An inactive stat tile's label** is no longer faded below the 4.5:1 contrast the audit requires. ([pull request 6](https://github.com/secretcity/secretcity-dev-kit/pull/6))

### Migrating an app on 1.2.0

[`docs/migrating-to-2.md`](docs/migrating-to-2.md) is the one procedure: follow it from the first step to the last, in order, because the order of the owner's steps (disconnecting Workers Builds, copying the state exports, adopting the live Worker) matters. Kit tags must be standard version numbers, because Copier refuses anything else ([`docs/baseline.md`](docs/baseline.md#versioning)).

## 1.2.0 (2026-12-01)

For a code host with no CI runner: the ready check runs on a maintainer's machine and is recorded on the commit.

### Added

- **`vp run ready:report`.** Runs `vp run --no-cache ready` and records the result as a commit status named `ready`, through `glab` (`forge: gitlab`) or `gh` (`forge: github`). It refuses a working tree with changes and a commit the code host does not have yet. See "A code host with no runner" in [`docs/baseline.md`](docs/baseline.md).
- **`READY_RUNS_LOCALLY`.** On GitLab, setting this CI/CD variable to `true` stops `.gitlab-ci.yml` from making pipelines, so no job waits for a runner that never comes.

### Migrating an app on 1.1.0

1. `copier update --vcs-ref v1.2.0`, then set `baseline.version: 1.2.0` in `service.yaml` and run `vp run ready`.
2. Only on a code host with no runner: set `READY_RUNS_LOCALLY` to `true` in the project's CI/CD variables, and run `vp run ready:report` after each push.

## 1.1.0 (2026-11-30)

Seams for copies of the kit that carry their own theme, code host and sign-in: a theme is a folder, the code host is a setting, the sign-in and state choices of an Access-only account are options, and a copy can be an overlay that adds files without editing the kit's ([overlay](docs/overlay.md)).

### Added

- **Themes as folders.** A theme is `packages/ui/themes/<id>/` (`tokens.json`, `README.md`, and optionally `theme.css`, `brand.mjs` and `marks/`), and `service.yaml` `brand.theme` picks one; no `brand.theme` means `secretcity`. The token generator writes `theme-extension.css` from the theme's `theme.css`, the brand generator takes the theme's `tile`, `icon` and `manifest` hooks, and `token-contrast.test.ts` and the new `themes.test.ts` hold every theme folder to the same floor ([themes](docs/design-system.md#themes)). `kit:init` takes `--theme`.
- **The code host.** `service.yaml` `forge: github | gitlab` (default github). On gitlab, `repository` is a group path on any GitLab server and `catalog:validate` matches it against the origin; `.gitlab-ci.yml` runs `vp run ready` and the secrets scan; `vp run preview:status` reads GitLab commit statuses through `glab`; `ship-change` names the `glab` commands. Copier asks for the forge and keeps one CI file; `kit:init` takes `--forge`. BL-504 checks a GitLab pipeline for deploy steps too.
- **An existing login method.** `access.loginMethod` names a login method on the account (a company identity provider, say); the Access application allows only it and the deploy never creates or changes it. Empty keeps sign-in by One-time PIN.
- **Address domains.** `access.emailDomains` lets Access admit whole address domains; the Worker still admits only the listed addresses.
- **Where state lives.** `alchemy.stateStore` gives an app its own store Worker (`workerName`, `domain`), or `backend: local` keeps the state in the ignored `.alchemy/state/` for an account where Access fronts every hostname.
- **The app's own hostname.** `cloudflare.domain` attaches a hostname to the Worker as a custom domain, behind the same Access application, after the apply that puts Access in front of it.
- **Theme label and footer credit.** A theme's `tokens.json` carries a `label`, which the admin theme switch and the Kumo pages show in place of "secretcity", and `service.yaml` `brand.credit` (`{ label, href }` or `false`) sets the footer credit. Both are written to `apps/web/src/brand.ts`.
- **Overlays.** `vp run kit:overlay-check` (part of `ready`) fails when a copy with a `kit-overlay.json` changes a kit file, and `--outgoing <commit>` says whether a commit is safe to send to the kit. Agents read `AGENTS.overlay.md` when it exists.

### Changed

- The secretcity tokens moved from `packages/ui/design-system/tokens.json` to `packages/ui/themes/secretcity/tokens.json`; the package export `@secretcity/ui/design-system/tokens.json` is now `@secretcity/ui/themes/<id>/tokens.json`. Generated files say they come from the theme.
- A failed Alchemy state read stops the deploy; it is no longer taken for an empty state.

### Fixed

- An app made with `vp run kit:init` passes `vp run ready`: `kit:init` renames the Worker test's example hostname with the stack id and refreshes create-app's template copy, `create-app` reads the template's own ids, name and family instead of the kit's, the frame-settings test reads the app id from `service.yaml`, and `brand:generate` keeps the page title and default description in step with `brand.name`. The BL-504 test no longer needs a GitHub workflow in the app.

### Migrating an app on 1.0.0

1. On a clean branch, `copier update --vcs-ref v1.1.0`, and answer the new `forge` question (github unless the repository is on GitLab).
2. If you edited `packages/ui/design-system/tokens.json`, move your file to `packages/ui/themes/<your id>/tokens.json`, add a `README.md` there with a `## Marks` section, set `service.yaml` `brand.theme: <your id>`, and move any rules you added to the kit's theme or override stylesheets into the theme's `theme.css`. Otherwise do nothing: the default theme is the one you had.
3. A theme folder of your own also needs a `label` in its `tokens.json`.
4. Add `@import "@secretcity/ui/theme-extension.css";` after the other `@secretcity/ui` imports in `apps/web/src/style.css` if the update did not.
5. Set `baseline.version: 1.1.0`, then run `vp run tokens:generate`, `vp run brand:generate`, `vp run baseline:sync-migrations` and `vp run ready`.
6. The new `service.yaml` fields are optional; an app that leaves them out deploys as it did on 1.0.0.

## 1.0.0 (2026-11-28)

The first public release of the secretcity dev kit: a baseline for web apps on Cloudflare Workers that anyone can clone and deploy to their own Cloudflare account with one guided command, `vp run deploy` ([first deploy](docs/first-deploy.md)).

### What it includes

- **A demo app** in React with Cloudflare's Kumo components and the secretcity.dev design system ([design system](docs/design-system.md)), with pattern pages for tables, forms, charts and flows.
- **Sign-in by one-time PIN.** Cloudflare Access emails a code to an address listed in `service.yaml` `access`; the Worker verifies the Access token and gives each person the `admin` or `member` role from the same lists ([sign-in and roles](docs/baseline.md#sign-in-and-roles)). `vp run deploy` finds the account's One-time PIN login method, or turns it on after a typed yes, and the Access application allows only it. Other login methods on the account are never used, changed or removed. Identity-provider group lists are an optional extra for providers that send groups.
- **A user directory** in D1 with read-only admin pages, and an optional assistant panel with an admin on/off switch ([assistant panel](docs/assistant.md)).
- **One-command deploy.** `vp run deploy` shows every change as a plan and waits for a typed `yes`; it creates the databases, the state-export bucket and the Access application, uploads the Worker and prints its workers.dev address. A custom domain is one `service.yaml` setting. Credentials come from an ignored `.env` file or the environment.
- **Alchemy state in your account**, exported to a private R2 bucket before every deploy ([state](docs/state.md)).
- **Checks.** `vp run ready` formats, lints, type-checks and tests the repository and runs `baseline-check`, which reports each baseline rule by id with the file, line and fix ([baseline](docs/baseline.md)).
- **Agent skills** for common jobs (a new app, a page, a resource, shipping a change), indexed in [`AGENTS.md`](AGENTS.md).
- **Docs** for [troubleshooting, costs and upgrades](docs/troubleshooting.md) and [how changes are made](docs/how-we-work.md).

### Upgrading a copy made before 1.0

Earlier releases were not public. If you hold a copy made from one, take 1.0 with `copier update --vcs-ref <1.0.0 tag>` on a clean branch. `copier update` deletes `9001_baseline_app_user_profiles.sql` and `9002_baseline_module_policy.sql`, which 1.0 retires; if your database applied them, restore them before deploying, because Alchemy refuses a deploy when an applied migration is missing: `git checkout HEAD -- migrations/9001_baseline_app_user_profiles.sql migrations/9002_baseline_module_policy.sql`. baseline-check accepts them with their released bytes.
