# Architecture

How an app built from the kit is put together, who owns each part, and the decisions behind it. Decision records are in [`../decisions`](../decisions).

## One Worker, one repository

Each app is one Cloudflare Worker in one Git repository:

```text
apps/web/src/        React app (Kumo components, design-system styles); routes/ holds the file-based routes
apps/web/worker/     Worker: serves the built app and the /api routes
packages/ui/         Design-system tokens, Kumo theme, shared wrappers, chart palette
packages/app-worker/ Worker baseline: Access sign-in, roles from the `service.yaml` sign-in lists, user directory, D1 migrations
packages/baseline-check/ The conformance checker (`vp run baseline:check`)
packages/preview-verify/ Headless-Chrome verification of a Preview (`vp run preview:verify`, a root script that runs the one in `apps/web`)
packages/create-app/ `vp create app`: writes a new app into a monorepo that vendors the baseline
migrations/          D1 schema, numbered SQL files (baseline copies plus the app's own)
tooling/             Generators and checks: tokens, brand, kit:init, service manifest
alchemy.run.ts       The app's supporting resources
apps/web/cloudflare.config.ts  Worker configuration: the production mode and the Preview mode (ctx.isPreview)
service.yaml         The app's identity: id, repository, brand, deployment owner
```

## Routing

The app is a single-page app on [TanStack Router](https://tanstack.com/router) (baseline rule BL-407). Pages are files under `apps/web/src/routes`: `index.tsx` is `/`, `patterns.charts.tsx` is `/patterns/charts`, `admin.users.tsx` is `/admin/users`, and `__root.tsx` is the root layout that renders `AppFrame` around an `<Outlet />`. The Vite plugin (`@tanstack/router-plugin/vite`, in `apps/web/vite.config.ts`) turns the folder into `src/routeTree.gen.ts` on every dev start and build; that file is generated but committed, so type-checks work before a build. Each route splits its own chunk (`autoCodeSplitting`).

- **Page metadata.** A route declares `staticData: { page: pageFor("/path") }`, reading the one entry of `src/lib/site-map.ts` (path, title, description, section, frame, order); the root layout reads the deepest match for the heading, the document title and the section sub-navigation, so adding a page never touches the shell. The rail, top bar, footer and guides side navigation are derived from the site map in `src/lib/navigation.ts`, which adds the rail's icons by path.
- **Typed search parameters.** A route validates its search with a Zod schema (`validateSearch`), so `Route.useSearch()` is typed and bad input falls back to a default: `/admin/users?tab=roles` and `/admin/theme?tab=preset` are the examples.
- **Shared state.** Settings, the signed-in person and the colour mode load once in `AppStateProvider` (`src/lib/app-state.tsx`); pages read them with `useAppState()` instead of taking props from the shell.
- **Links.** The shell takes a `renderLink`; `src/lib/router-link.tsx` renders anchors that navigate through the router's history without a page load. Modified clicks and absolute URLs keep the browser's behaviour.
- **404.** The root route's `notFoundComponent` renders inside the shell for an address no route matches.

Cloudflare serves the built app as static assets with `notFoundHandling: "single-page-application"`: any address with no file falls back to `index.html`, and the router takes over in the browser. `/api/*`, `/admin` and `/admin/*` run the Worker first (`assets.runWorkerFirst` in `cloudflare.config.ts`), so the Access and role checks cover them: a non-admin gets 403 for an admin page as well as for its API.

## Who owns what

| Part                                        | Owner                                         | How it changes                                                                    |
| ------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------- |
| Worker code, production and Previews        | Workers Builds                                | Push to `main`, or to any other branch for a Preview                              |
| D1 databases and other supporting resources | The app's Alchemy stack, stage `prod`         | `vp run infra:plan`, then a person runs `vp run infra:deploy`                     |
| The state store                             | Alchemy, once per account ([state](state.md)) | `vp run deploy` creates it after you confirm                                      |
| Checks                                      | GitHub Actions                                | `vp run ready` and a gitleaks scan on every push; holds no Cloudflare credentials |

Each resource has exactly one owner, so no two tools fight over it. Alchemy never uploads the Worker, and Workers Builds never creates a database. [ADR 0001](../decisions/0001-alchemy-app-resource-lifecycle.md) records why.

## Identity and access

Two checks, in order:

1. **Cloudflare Access** stands in front of every Worker and Preview in the account and lets in only the people its policy allows.
2. **The Worker** verifies the Access JWT on every API request (`authenticateAccessRequest` in `packages/app-worker/src/access.ts`): it fetches the team's signing keys, checks issuer, audience, signature and expiry, then derives the app role (`admin` or `member`) from the sign-in lists in `service.yaml` (the address in the token, and optionally the person's identity-provider groups), as the app's `APP_ROLES` binding, and records it in D1. It fails closed: with no `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD`, every API request gets a 503.

The Worker does not trust Access alone, so a misconfigured route or policy cannot open the app. Roles are decided on every request by `authorizeAppRole` in `packages/app-worker/src/app-roles.ts`, from the lists in `service.yaml` `access`: an address in `adminEmails` is an admin, one in `memberEmails` a member, and anyone else is refused with a "not on the list" page. Groups from your identity provider are an optional second source (`adminGroups`, `memberGroups`). There is no first-user admin and no invitation; `/admin/users` lists who has signed in and their role, read-only. [Sign-in and roles](baseline.md#sign-in-and-roles) has the full rules.

In local development (`vp run dev`, which runs `cf dev`), the Worker skips Access and signs you in as `admin@example.test`, in the app's first admin group (an admin when the policy lists none). That path exists only in development builds. To try another address or groups, change the `LOCAL_USER_EMAIL` and `LOCAL_USER_GROUPS` defaults, the two `bindings.text("")` lines in `apps/web/cloudflare.config.ts`, on your machine and do not commit them. A value in `.dev.vars` does not reach them: `cf dev` applies `apps/web/.dev.vars` only to bindings declared as secrets.

## Data and Previews

- D1 holds users, app settings (title, logo path, theme) and each user's colour-mode preference.
- Every row carries a deployment key. Production uses one key; each Preview uses its hostname, so Previews sharing the Preview database do not see each other's rows. This is logical separation in one database, not physical isolation.
- Schema changes are new numbered files in `migrations/`. Alchemy applies them remotely; `vp run infra:dev:migrate` applies them to the local simulation `cf dev` uses.
- The baseline migrations (`0001`–`0004` and `9003` onward) live in `packages/app-worker/migrations/` and are copied byte for byte into the app's `migrations/`, because Alchemy and `cf d1 migrations apply` read one folder. After taking a kit update run `vp run baseline:sync-migrations`; baseline-check rule BL-201 fails when a copy drifts. App migrations are numbered below 9000 (BL-202).

## Browser security

`apps/web/public/_headers` sets a strict Content Security Policy: same-origin scripts, styles, fonts, images and API calls only, no inline scripts or `<style>` elements (inline `style` attributes only, `style-src-attr 'unsafe-inline'`, for the Kumo components that set them), and no framing of the app (`frame-ancestors 'none'`; with a dock origin set, `frame-src` allows that one origin so the app can frame the chat). Fonts are self-hosted. HSTS, `nosniff`, a strict referrer policy and a cross-origin opener policy come with it. `preview-verify` loads the built app under this policy on every Preview and fails on a violation; [`kumo.md`](kumo.md) explains the one Base UI setting that makes that possible.

## Taking kit updates

Copier records the kit release in `.copier-answers.yml`. To take a newer release, work on a clean branch, never `main`.

1. `copier update --vcs-ref <tag>` merges the release and stops at each conflict. Resolve them. If `service.yaml` has a `template` block, set its `version` to match (the kit's own has none).
2. Regenerate what a release may have changed: `vp run tokens:generate`, `vp run brand:generate`, `vp run baseline:sync-migrations`, and `vp run agent-docs:generate` if the app serves the agent docs.
3. Set `baseline.version` in `service.yaml` to the release, then run `vp run ready`.
4. If `baseline-check` names a rule, follow the "Migrating an app on x" list in the [CHANGELOG](../CHANGELOG.md) for each release since the app's version. The `align-app` skill walks through it.
5. Open a pull request. A person merges it.
