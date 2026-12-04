# Architecture

<!-- summary: How an app fits together; who owns what -->

How an app built from the kit is put together, who owns each part, and the decisions behind it. Decision records are in [`../decisions`](../decisions).

## One Worker, one repository

Each app is one Cloudflare Worker in one Git repository:

```text
apps/web/src/        React app (Kumo components, design-system styles); routes/ holds the file-based routes
apps/reference/      The kit's reference site (published at https://kit.secretcity.dev): a static React site with every pattern and sample data. It stays in the kit and is not copied into an app; it has its own public stack ([the kit's reference site page](https://github.com/secretcity/secretcity-dev-kit/blob/main/docs/reference-site.md))
apps/web/worker/     Worker: serves the built app and the /api routes
packages/ui/         Design-system tokens, Kumo theme, shared wrappers, chart palette
packages/app-worker/ Worker baseline: Access sign-in, roles from the `service.yaml` sign-in lists, user directory, D1 migrations
packages/baseline-check/ The conformance checker (`vp run baseline:check`)
packages/preview-verify/ Headless-Chrome verification of a Preview (`vp run preview:verify`, a root script that runs the one in `apps/web`)
packages/create-app/ `vp create app`: writes a new app into a monorepo that vendors the baseline
migrations/          D1 schema, numbered SQL files (baseline copies plus the app's own)
tooling/             Generators and checks: tokens, brand, kit:init, service manifest
alchemy.run.ts       The app's Alchemy stack: the Worker, its D1 database and, in production, the Access application (kit file)
infra/app.ts         Your own resources and Worker bindings; empty in the kit, never overwritten by a kit release
service.yaml         The app's identity: id, repository, brand, deployment owner
```

## Routing

The app is a single-page app on [TanStack Router](https://tanstack.com/router) (baseline rule BL-407). Pages are files under `apps/web/src/routes`: `index.tsx` is `/`, `profile.tsx` is `/profile`, `admin.users.tsx` is `/admin/users`, and `__root.tsx` is the root layout that renders `AppFrame` around an `<Outlet />`. The Vite plugin (`@tanstack/router-plugin/vite`, in `apps/web/vite.config.ts`) turns the folder into `src/routeTree.gen.ts` on every dev start and build; that file is generated but committed, so type-checks work before a build. Each route splits its own chunk (`autoCodeSplitting`).

- **Page metadata.** A route declares `staticData: { page: { title, description, section? } }`; the root layout reads the deepest match for the heading, the document title and the section sub-navigation, so adding a page never touches the shell. The navigation lists themselves are in `src/lib/navigation.ts` (the kit's), which puts the app's own groups from `src/app/navigation.ts` first.
- **Typed search parameters.** A route validates its search with a Zod schema (`validateSearch`), so `Route.useSearch()` is typed and bad input falls back to a default: `/admin/users?tab=roles` and `/admin/theme?tab=preset` are the examples.
- **Shared state.** Settings, the signed-in person and the colour mode load once in `AppStateProvider` (`src/lib/app-state.tsx`); pages read them with `useAppState()` instead of taking props from the shell.
- **Links.** The shell takes a `renderLink`; `src/lib/router-link.tsx` renders anchors that navigate through the router's history without a page load. Modified clicks and absolute URLs keep the browser's behaviour.
- **404.** The root route's `notFoundComponent` renders inside the shell for an address no route matches.

Cloudflare serves the built app as static assets with `notFoundHandling: "single-page-application"`: any address with no file falls back to `index.html`, and the router takes over in the browser. `/api/*`, `/admin` and `/admin/*` run the Worker first (`assets.runWorkerFirst` in `alchemy.run.ts`), so the Access and role checks cover them: a non-admin gets 403 for an admin page as well as for its API.

## Who owns what

| Part                                                                    | Owner                                                      | How it changes                                                                     |
| ----------------------------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| The Worker, its D1 database, other resources and the Access application | The app's Alchemy stack (`alchemy.run.ts`, `infra/app.ts`) | `vp run infra:plan`, then a person runs `vp run infra:apply <code>`                |
| Local development                                                       | `alchemy dev`                                              | `vp run dev`: local state, local emulation, no account                             |
| The state store and its export bucket                                   | Alchemy, once per account ([state](state.md))              | A person runs `vp run state:bootstrap` and confirms; `vp run state:check` reads it |
| Checks                                                                  | GitHub Actions                                             | `vp run ready` and a gitleaks scan on every push; holds no Cloudflare credentials  |

Each resource has exactly one owner, so no two tools fight over it. The Alchemy stack declares the Worker and everything it binds, so one plan shows the whole change and the Worker's `Env` type is inferred from it (`Cloudflare.InferEnv`); there is no generated type file and no separate Worker configuration file. A person approves every deploy. [ADR 0001](../decisions/0001-alchemy-app-resource-lifecycle.md) records the earlier arrangement, in which another service uploaded the Worker.

### Stages

The stack runs in three kinds of stage, and `alchemy.run.ts` refuses any other name:

- `prod` is production. The stack declares the Cloudflare Access application first, from `service.yaml` `access`, for the Worker's hostnames (its custom domain when `cloudflare.domain` is set, and its workers.dev name), and the Worker binds the application's audience, so the Worker never exists without Access in front of it.
- `pr-<n>` is the Preview of pull request `n`. It declares no Access application. Its `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN` bindings come from `PREVIEW_ACCESS_AUD` and `PREVIEW_ACCESS_TEAM_DOMAIN` in the environment of the run; when they are empty the Worker refuses every request (fail closed). Every physical resource name carries the stage, so a Preview never shares a database with production.
- The local stage is what `vp run dev` uses. It declares no Access application and keeps its state under `.alchemy/` on your machine.

### Adding your own resources

`infra/app.ts` is yours. Declare a bucket, namespace or queue there and return it in `env`; the same plan creates it and it appears in `Env` under the same name. The file lists the binding names the kit uses itself, which you may not reuse. The `add-resource` skill walks through it.

## Identity and access

Two checks, in order:

1. **Cloudflare Access** stands in front of every Worker and Preview in the account and lets in only the people its policy allows.
2. **The Worker** verifies the Access JWT on every API request (`authenticateAccessRequest` in `packages/app-worker/src/access.ts`): it fetches the team's signing keys, checks issuer, audience, signature and expiry, then derives the app role (`admin` or `member`) from the sign-in lists in `service.yaml` (the address in the token, and optionally the person's identity-provider groups), as the app's `APP_ROLES` binding, and records it in D1. It fails closed: with no `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD`, every API request gets a 503.

The Worker does not trust Access alone, so a misconfigured route or policy cannot open the app. Roles are decided on every request by `authorizeAppRole` in `packages/app-worker/src/app-roles.ts`, from the lists in `service.yaml` `access`: an address in `adminEmails` is an admin, one in `memberEmails` a member, and anyone else is refused with a "not on the list" page. Groups from your identity provider are an optional second source (`adminGroups`, `memberGroups`). There is no first-user admin and no invitation; `/admin/users` lists who has signed in and their role, read-only. [Sign-in and roles](baseline.md#sign-in-and-roles) has the full rules.

In local development (`vp run dev`, which runs `alchemy dev` on the Vite dev server), the Worker skips Access and signs you in as `admin@example.test`, or `LOCAL_USER_EMAIL` from `.dev.vars`, in the app's first admin group, or the groups in `LOCAL_USER_GROUPS`. That path exists only in development builds.

## Data and Previews

- D1 holds users, app settings (title, logo path, theme) and each user's colour-mode preference.
- Production keeps an unused, retained `<id>-users-preview` only so 1.x apps keep their data (docs/state.md); it takes one database slot, and each Preview has its own database.
- Every row carries a deployment key. Production uses one key; each Preview uses its hostname. Every Preview has its own database, so a Preview never sees production's rows or another Preview's; the key is a second guard inside each database.
- Schema changes are new numbered files in `migrations/`. Alchemy's D1 resource applies them: to the local database under `vp run dev`, and to the account's database on a person's `vp run infra:apply <code>`. There is one migration applier, so no separate local migration command exists.
- The baseline migrations (`0001`–`0004` and `9003` onward) live in `packages/app-worker/migrations/` and are copied byte for byte into the app's `migrations/`, because Alchemy's D1 resource reads one folder. After taking a kit update run `vp run baseline:sync-migrations`; baseline-check rule BL-201 fails when a copy drifts. App migrations are numbered below 9000 (BL-202).

## Browser security

`apps/web/public/_headers` sets a strict Content Security Policy: same-origin scripts, styles, fonts, images and API calls only, no inline scripts or `<style>` elements, and no framing of the app (`frame-ancestors 'none'`; with a dock origin set, `frame-src` allows that one origin so the app can frame the chat). Fonts are self-hosted. HSTS, `nosniff`, a strict referrer policy and a cross-origin opener policy come with it. `preview-verify` loads the built app under this policy on every Preview and fails on a violation; [`kumo.md`](kumo.md) explains the one Base UI setting that makes that possible.

## Taking kit updates

Apps are created with Copier, which records the kit release in `.copier-answers.yml`. To take a newer release, on a clean branch run `copier update --trust --vcs-ref <release>` (`--trust` runs the kit's update guard, which refuses a detached app), resolve the conflicts, if `service.yaml` has a `template` block, update its `version` to match (the kit's own `service.yaml` has none; leave it that way), and run `vp run ready`. Re-run `vp run tokens:generate` and `vp run brand:generate` after the update, since both generators may have changed.
