# Changelog

Releases are Git tags (`copier copy --vcs-ref <tag>`). The baseline contract these releases implement is [`docs/baseline.md`](docs/baseline.md).

## Unreleased

The kit's own app becomes a kit explainer, readable by people and by agents, and the docs are corrected and shortened.

### Added

- **A kit explainer Home.** `/` explains the kit top to bottom: what it is, the five rules that never change (each with the baseline rule that checks it), starter prompts with copy buttons, the fifteen skills, the pattern pages, what the platform does not do, and where an agent reads first. One kit guide (`apps/web/src/lib/kit-guide.ts`) feeds it, and a test holds its rules and skills equal to `AGENTS.md`.
- **A site map.** `apps/web/src/lib/site-map.ts` lists every built page once (path, title, description, section, frame, order). Each route reads its `staticData.page` from it, and the rail, top bar, footer and guides navigation are derived from it. A test fails when a route file and the site map disagree.
- **Markdown for agents.** Every guide and pattern page has a Markdown edition in `apps/web/public` (its path with `.md`, `/index.md` for Home), and `/llms.txt` and `/llms-full.txt` list and join them. `vp run agent-docs:generate` writes `/index.md`, `/llms.txt` and `/llms-full.txt`; `vp run agent-docs:check` fails on drift and now runs in `vp run ready`.
- **Copy as Markdown and Open as Markdown** (`MarkdownActions`) on every page that has an edition.
- **Starter prompts.** One list (`STARTER_PROMPTS`) of short, rule-first prompts, each naming the skill it loads, shown on Home and written into the Markdown.
- **Accessibility.** A skip link, charts and shared frames that are keyboard-usable (no stray tab stops in charts), and legibility fixes on the pattern pages.
- **A theme-independent palette test.** The data palette test reads its series through the selected theme's tokens, so a theme with its own palette can pass it.
- **Inter's licence** beside the font in `apps/web/public/fonts/`, and `apps/web/.dev.vars.example`, which says that `cf dev` applies `.dev.vars` to secrets only.
- **Decision 0003**, which keeps the design standard's choices and where the kit departs from its drawings (they were a "Decisions" table in the design-system doc).

### Changed

- **Routes moved, merged or cut.** There are no redirects for the old sample URLs, except `/admin`.

  | Old                                                                                                 | New                                                                            |
  | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
  | `/colour`                                                                                           | `/guides/colour`                                                               |
  | `/components`                                                                                       | `/patterns/components`                                                         |
  | `/shell`                                                                                            | `/patterns/shell`                                                              |
  | `/patterns/services`                                                                                | `/patterns/tables`                                                             |
  | `/patterns/services/service-a`                                                                      | `/patterns/detail`                                                             |
  | `/guides/data-display/choosing-a-chart`                                                             | `/guides/charts`                                                               |
  | `/guides/data-display` (a hub of one child)                                                         | `/guides/data-display` (the page itself)                                       |
  | `/kumo`, `/kumo/components`, `/kumo/metrics`, `/kumo/navigation`, `/kumo/structure`, `/kumo/themes` | `/kumo` (one page, a section each; theme token rows moved to `/guides/colour`) |
  | `/admin` (a hub)                                                                                    | redirects to `/admin/users`                                                    |

- The landing page and the hub pages' invented figures and literal counts are gone; counts come from the lists that own them.
- `create-app:sync-template` writes the placeholder deployment record. `apps/web/deployment.json` is replaced by the placeholders a new app starts with (database ids `00000000-0000-4000-8000-00000000000x`, an empty Access audience), `emailDomains` is blanked with the other sign-in settings, and `.tanstack` is skipped. Before this, a real deploy of the kit's own app would have put its ids into the template.
- `preview-verify` expects the shell's `data-theme` to equal `service.yaml` `brand.theme` (`secretcity` when unset). The never-existing theme `secretcity-ops` is no longer accepted by name. Screenshots stay at 1280 and 390 px.
- `AGENTS.md`, `README.md` and the docs are rewritten rule-first, each fact in one owner. `docs/how-we-work.md` is removed (its content is in `AGENTS.md` and the `ship-change` skill). The README no longer carries the glossary or the steps for taking a release; those moved to `docs/architecture.md` and the changelog.
- The package `license` field is `MIT` in every package.json. Package versions are independent of the kit's version.
- Three review test files got descriptive names: `frame-rules.adversarial.test.ts`, `sync-frame-settings.adversarial.test.mjs` and `assistant-panel-and-forms.adversarial.test.tsx`.

### Fixed

- **Local sign-in.** The docs said `LOCAL_USER_EMAIL` comes from `.dev.vars`. It does not: `cf dev` applies `.dev.vars` only to bindings declared as secrets, and `LOCAL_USER_EMAIL` and `LOCAL_USER_GROUPS` are plain text bindings. Local development signs in as `admin@example.test`; to try another address, change the two `bindings.text("")` defaults in `apps/web/cloudflare.config.ts` on your machine. The root `.dev.vars.example`, which listed variables that were ignored, is gone.
- **Secrets command.** `cf workers secrets bulk` takes `--worker` and `--file <secrets.json>` (names to values; `null` deletes; keys left out are unchanged), not `--secrets @<file>` or standard input. Use `--dry-run` to check the value shape, and never `--body`, which puts values on the command line.
- The baseline docs name `frame.assistant.origin`, not the older `frame.dockOrigin` (still read as a fallback). `NOTICE.md` names the `d.` tile. The Content Security Policy is described exactly: no inline `<style>` elements or scripts; inline `style` attributes are allowed for the Kumo components that set them.
- Wrong pointers in the `new-app`, `align-app` and `release-baseline` skills and `packages/app-worker/README.md`; the destructive-button contradiction and a garbled sentence in the design-system doc; internal leftovers (private tool and repository names) removed from the docs, skills and `.gitignore`.

### Migrating an app on 1.3.0

1. `copier update --vcs-ref <tag>`, then set `baseline.version` in `service.yaml` to the release and run `vp run ready`.
2. An app that kept the sample pages: the routes above moved. Update any link or bookmark that names an old path, and copy the new `apps/web/src/lib/site-map.ts` entries if you list pages there. Nothing redirects from the old paths.
3. An app that removed the sample pages has nothing to do, except to take the new scripts if it wants the agent docs: add `agent-docs:generate` and `agent-docs:check` (from the root `package.json`) and put `vp run agent-docs:check` in `ready`. `preview:verify` now reads `brand.theme`: an overlay with its own theme needs no change.
4. Delete the root `.dev.vars.example` if you copied it, and do not rely on `.dev.vars` for `LOCAL_USER_EMAIL`.
5. If your own docs or scripts push secrets, replace `--secrets @<file>` with `--file <secrets.json>`.
6. If you run `create-app:sync-template` in a copy that deployed the kit's own app, run it once more: the template's `deployment.json` becomes the placeholders.

## 1.3.0 (2026-12-02)

A theme can draw its favicon and its app icons differently, and describe its own colours.

### Added

- **The icon's purpose.** A theme's `brand.mjs` `icon(context)` hook now gets `context.purpose`: `"favicon"` for `favicon.svg`, `"app"` for the touch and PWA icons (which a phone fills behind), `"maskable"` and `"small"` (the 16 to 48 pixel favicons). A theme can, for example, place its mark on a clear ground in the browser tab and on white on a phone. A hook that ignores it draws what it drew before, so every existing icon is unchanged.
- **A colour's use, from the theme.** A colour token in a theme's `tokens.json` may carry `usage`, as data tokens already do. For a kit colour it replaces the kit's wording in the design-system doc; a colour the theme adds gets its own row (interface colours in the interface table, `data-*` in the status table). A test fails when a theme adds an interface colour with no `usage`.

### Changed

- Copier leaves an overlay's `AGENTS.overlay.md` and `CHANGELOG.overlay.md` out of the apps it makes, as it already left out `kit-overlay.json`: they describe the overlay's own repository. An app that has them from an earlier update can delete them.
- The type table in the design-system doc names each style's font from the theme's `type.families`, not from fixed names.

### Migrating an app on 1.2.0

1. `copier update --vcs-ref v1.3.0`, then set `baseline.version: 1.3.0` in `service.yaml` and run `vp run ready`. Nothing else changes.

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
- **Docs** for [troubleshooting, costs and upgrades](docs/troubleshooting.md) and how changes are made (since folded into `AGENTS.md`).

### Upgrading a copy made before 1.0

Earlier releases were not public. If you hold a copy made from one, take 1.0 with `copier update --vcs-ref <1.0.0 tag>` on a clean branch. `copier update` deletes `9001_baseline_app_user_profiles.sql` and `9002_baseline_module_policy.sql`, which 1.0 retires; if your database applied them, restore them before deploying, because Alchemy refuses a deploy when an applied migration is missing: `git checkout HEAD -- migrations/9001_baseline_app_user_profiles.sql migrations/9002_baseline_module_policy.sql`. baseline-check accepts them with their released bytes.
