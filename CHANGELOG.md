# Changelog

Releases are Git tags (`copier copy --vcs-ref <tag>`). The baseline contract these releases implement is [`docs/baseline.md`](docs/baseline.md).

## Unreleased

### Added

- **`vp run state:check`.** Read-only. Says whether Alchemy's state store is `missing`, `current` or `outdated`, and whether the retained export bucket is there, with exit codes 0, 10, 11 and 20 (cannot tell). It never creates, upgrades or writes anything. See [`docs/state.md`](docs/state.md).
- **A retained state-export bucket.** `vp run state:bootstrap` now creates, beside the state store, an account-level R2 bucket named `<state store name>-exports` (default `alchemy-state-store-exports`) that no app stack declares, so `alchemy destroy` cannot remove the backups.
- **Alchemy owns the Worker.** `alchemy.run.ts` now declares the Worker with `Cloudflare.Website.Vite`, together with its D1 database and, in production, the Cloudflare Access application. One plan shows the whole change and one `vp run deploy` applies it. The Worker's `Env` type is inferred from the stack (`Cloudflare.InferEnv`), so no type file is generated.
- **`infra/app.ts`, the app's extension point.** It ships empty and a kit release never overwrites it. A resource declared there and returned in `env` is created by the same plan and appears in `Env` under the same name. The names the kit binds itself are listed in the file, and the stack refuses a duplicate.
- **Stages.** `prod` is production, `pr-<n>` is a Preview and the local stage is what `vp run dev` uses; any other name is refused. Production declares the Access application in the stack from `service.yaml` `access`. A Preview declares none: its `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN` come from `PREVIEW_ACCESS_AUD` and `PREVIEW_ACCESS_TEAM_DOMAIN`, and while they are empty the Worker refuses every request.
- **Apps stay upgradable.** Every app made from the kit carries `kit-app.json`, which lists the files it owns, and the stay-upgradable rule in `AGENTS.md`. `vp run kit:upstream-check` (part of `ready`; `kit:overlay-check` is the same command) fails when an app edits a kit file, using the snapshot in `tooling/kit/kit-files.json` that `vp run kit:files` writes. Baseline rule BL-801 holds `kit-app.json` and the rule block. `vp run kit:remove-rule` lets the person remove the rule with a dated record while the app keeps taking releases. Extension points for the app's Worker routes and tools, navigation entries, styles and agent rules are in [`docs/upgrades.md`](docs/upgrades.md).
- `kit:init` writes `kit-app.json` and `AGENTS.app.md`, and no longer edits the Worker test.
- **`vp run kit:detach`.** With the person's express approval, an agent runs `vp run kit:detach -- --approved-by "<name>" --reason "<one line>"` to turn an app into a standalone repository. It refuses without both flags, writes a dated decision record in `decisions/` that names the person and the reason, sets `upstream` to `standalone`, adds `_detached: true` to `.copier-answers.yml` and replaces the rule block in `AGENTS.md` with a one-line note. `kit:upstream-check` prints the record and passes; without the record it fails, and BL-801 is an error. If a write fails, each file is put back through a temporary file and a rename, so nothing is changed. A detach killed part-way can be left half done: `git restore` on the tracked files and deleting the files `git status` lists recovers it. `copier.yml` gains an update guard that runs on every update: `copier update --trust` of a detached app stops before it writes anything, and updating now needs `--trust`. `copier recopy` is not guarded; `ready` fails afterwards. The `new-app`, `align-app`, `add-page` and `add-resource` skills now tell the agent to keep the app upgradable and what to do when a change needs a kit file.

- **A migration from 1.x to 2.0.** `copier update --trust` of a 1.x app now runs a migration from the kit's clone ([`docs/migrating-to-2.md`](docs/migrating-to-2.md)). Before the update it copies the demo files the app imports or edited to `apps/web/src/app/demo/`, copies the app's own pages and libraries from `pages/` and `lib/` to folders it owns, converts the bindings added to `cloudflare.config.ts` (a secret, a literal, an R2 bucket, a Queue) into `infra/app.ts` under their 1.x stack ids (for each declaration it can read by `name`, a plain string or a `${stackName}` template; otherwise, or when the declaration sets options besides `name`, it refuses before the update and says what to do), keeps each 1.x Preview resource declared with the `retain` policy so no plan deletes it, moves navigation entries and `types.ts` additions, keeps edited kit files in `docs/app/migration-2-0/` and puts the release's back, writes `kit-app.json` with `upstream: tracked` and stages what it wrote. After the update it writes the converted `infra/app.ts` and a stub for the app's Worker routes, sets `kit.tag` and lists conflict markers. It stops before changing anything on a binding it cannot convert without a guess (a KV namespace, a second D1 database, a jurisdiction, a consumer), a secret named `CLOUDFLARE_*`, `ALCHEMY_*` or `BASELINE_CHECK_*`, a demo import with `?raw` or a root-absolute path, or a change to `cloudflare.config.ts` outside `env`. The second step runs once per migration, guarded by a marker file, and a later update leaves the app's `infra/app.ts` alone. The operator steps (disconnect Workers Builds, make the secret values available, plan, first deploy) are in the migration guide; the migration never runs them.

### Changed

- Overlay `paths` entries follow the path grammar, and an entry without a final `/` names one file exactly. A missing `core.tag` in the clone now exits 2 instead of 1.
- **A lean starter.** `apps/web` starts with one starter page instead of the demo pages. The pattern, guide, colour, Kumo and shell pages moved to the kit's reference site in `apps/reference`: a static React site built from `packages/ui`, with no Worker and no sign-in. Copier leaves it out of an app, and `echarts` is no longer an app dependency.
- **`vp run state:bootstrap` is a separate command and the only way to create or upgrade the state store.** It refuses to run with `CI` set or without a terminal, shows what it will create and waits for a typed `yes`. `vp run deploy` and `vp run infra:plan` no longer create the store: they stop and name it. Every Alchemy process the kit starts carries `CI=true`, so Alchemy refuses to create or upgrade a store on its own.
- **The stack no longer declares the `<id>-infra-state` bucket.** State exports go to the retained bucket. An app deployed with 1.x must copy its old exports before it applies the next plan, which lists the old bucket for deletion ([`docs/state.md`](docs/state.md#an-app-deployed-with-a-1x-kit)).
- **`vp run dev` runs `alchemy dev`.** Local development uses Alchemy's local state under `.alchemy/` on a local stage, with local emulation of D1 and every other binding. It starts with no Cloudflare credentials and never reads the account or the state store. It is started only through `alchemyInvocation` in `tooling/kit/state-store.mjs`.
- **One migration applier.** Alchemy's D1 resource applies `migrations/`: remotely on a person's deploy, and locally under `vp run dev`. The separate local script is gone.
- **`vp run deploy` is one plan.** It no longer uploads the Worker with `cf deploy`, runs a second pass for Access on a first deploy, or writes `apps/web/deployment.json`. Commit `service.yaml` afterwards only if the deploy filled it in. `vp run infra:plan` runs with `CI=true`. There is still no guarded `infra:apply`: a person runs `vp run deploy`.
- **`vp run preview:status`** reads a check or status named `Preview` and its `Preview URL:` line, instead of a Workers Builds check.
- **`service.yaml` `cloudflare`** now names the stack file (`configPath: alchemy.run.ts`) and `deploymentOwner: alchemy`; the catalog validator expects both.

### Removed

- **`apps/web/cloudflare.config.ts`, `apps/web/deployment.json`, the generated Worker types and the `cf:types` script.** The stack replaces all four.
- **`tooling/kit/migrate-local-d1.mjs` and the `infra:dev:migrate` and `d1:migrate:local` scripts.** Alchemy applies migrations locally too.
- **The `cf` dependency and `KIT_WORKER_ID`.** Workers Builds and `cf deploy` no longer deploy the Worker, so the Workers Builds settings in the first-deploy guide are gone; `cf` stays useful as a person's own tool for reading the account.
- **`@secretcity/app-worker/preview-bindings`.** A Durable Object class declared in the stack is created for the stage that deploys it.

### Migrating an app on 1.2.0

1. Take the release with `copier update`, then move your own bindings from `cloudflare.config.ts` into `infra/app.ts` and delete `cloudflare.config.ts` and `deployment.json`.
2. Run `vp run ready`, then `vp run infra:plan` and read it: the Worker is now part of the stack, so a live Worker deployed another way needs its adoption planned with a person before any apply.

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
