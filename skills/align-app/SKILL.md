---
name: align-app
description: Brings an existing app or Worker onto a baseline release by running baseline-check and fixing BL-101 to BL-707 in order without touching live-state names. Use when asked to align, migrate, upgrade or conform an app that already runs, or to take a new baseline release. Not for starting an app (use new-app or new-service) and not for cutting a release (use release-baseline).
summary: Bring a running app onto a release
---

# Align an existing app

Alignment changes code, never live state. The rules are in [`docs/baseline.md`](../../docs/baseline.md); the checker is [`packages/baseline-check/README.md`](../../packages/baseline-check/README.md); the migration steps are in [`CHANGELOG.md`](../../CHANGELOG.md): for each release since the app's `baseline.version`, follow that entry's "Migrating an app on x" list in order (0.1 to 0.3, 0.7.0, 0.8.0 and later).

## Stay upgradable

An app made from the kit is aligned by taking the kit's release, not by editing its files. Check first: if `.copier-answers.yml` has `_detached: true` or `kit-app.json` says `"upstream": "standalone"`, the person detached it, and this skill's kit-release steps stop there: say so and ask the person what they want.

To take a kit release into a tracked app: run `vp run kit:upstream-check` and fix every finding first, so the update starts clean; then `copier update --trust --vcs-ref <tag>` (the person's step against a remote; the kit's update guard refuses a detached app before it writes anything); resolve conflicts by taking the kit's text for every kit file and keeping the app's own files; set `kit-app.json` `kit.tag` to the release it took; run `vp run kit:upstream-check` again and `vp run ready`. Fix baseline findings only in files the app owns ([`docs/upgrades.md`](../../docs/upgrades.md)).

If a fix needs a kit file, do not edit it. Choose, in this order: **take it to the kit** (propose the missing option and put the kit file back as shipped); **ask the person**; or **detach, only with their express approval** in conversation and their agreement that the app becomes standalone with no further kit updates, by running `vp run kit:detach -- --approved-by "<their name>" --reason "<one line>"`. Never detach on your own judgement or to make a check pass.

## Never rename (live state is keyed to these)

The stack id (`service.yaml` `id`), the Worker `name` in `cloudflare.config.ts`, Durable Object class names, D1, R2, KV and Queue names and bindings, routes and hostnames, Access application names, and the filename of every applied migration. Changing one is a planned migration with a person's sign-off.

## Procedure

1. Work on a branch. Run `vp run ready` or the app's own checks first and note what already fails, so you do not own it.
2. Run `node packages/baseline-check/bin/baseline-check.mjs <app-dir> --json` (the vendored copy in a monorepo: see the last section). Read every finding: rule, `file:line`, fix.
3. Fix by group, 1xx to 7xx, running the app's tests and the checker after each group:
   - **1xx identity**: `service.yaml` becomes schema 3 (`id`, `app`, `kind`, `repository`, `lifecycle`, `baseline`, `cloudflare`; a `hub` block from an older release is no longer allowed: delete it). `id` stays the live stack id. `app` is the app's id: lowercase kebab-case, unique, and equal to `id` unless the stack predates the naming rules (`agentic-inbox` is app `inbox`). BL-103 to BL-105 are retired in 1.0: an app that still depends on the 0.8.x agent-platform integration stays on the 0.8.x line; any other app removes that integration's entrypoints, route, bindings and variables when it takes 1.0.
   - **2xx people**: run `vp run baseline:sync-migrations` (or copy from `packages/app-worker/migrations/` byte for byte) to add `0001` to `0004` and `9003_baseline_assistant_panel.sql`; released migrations are never edited. `copier update` deletes `9001_baseline_app_user_profiles.sql` and `9002_baseline_module_policy.sql` (retired in 1.0); if the database applied them, restore them unchanged before any deploy, because Alchemy refuses a deploy when an applied file is missing: `git checkout HEAD -- migrations/9001_baseline_app_user_profiles.sql migrations/9002_baseline_module_policy.sql`. Existing own files that sit at 9000 or above and were never applied are renumbered below 9000; an applied one stays and you tell the person. Roles come from the `service.yaml` `access` email lists (BL-205); group lists match only when the login method sends groups, and the kit's One-time PIN sends none. The profile page shows who the person is and keeps only app-local preferences; the retired BL-203, BL-204 and BL-206 no longer apply.
   - **3xx assistant panel**: remove any bundled dock (BL-304): the panel is `AppFrame`'s, one frame from `service.yaml` `frame.assistant.origin`, so add the `frame` block to `service.yaml`, write `src/frame-settings.ts` (three plain string literals: `appId`, `atlasUrl`, `dockOrigin`) and pass `settings={FRAME_SETTINGS}` to `AppFrame`. `vp run frame:generate` exists only in the kit itself; in a monorepo write the file by hand and, when the origin is set, add `frame-src <origin>` after `connect-src` in `public/_headers`. BL-301 to BL-303 are retired in 1.0.
   - **4xx look and feel**: replace a per-app UI copy with `@secretcity/ui`: import tokens, the Kumo theme and `AppFrame` from it (it replaces `AppShell`: pass `settings`, turn `footer` into `footerItems`, drop `hideFooter` and `overlay`), replace hand-made chips, status dots and priority boxes with the badge wrappers, names, numbers and times with `AssetRef`, `Value` and `Time`, and rows of assets with `AssetTable`, set `data-theme="secretcity"` and `data-mode` on the root, delete the local theme and token files, then move product-only colours (finance's data colours) into one extension file that only references baseline tokens (BL-406). Remove hex literals, `!important` and `.kumo-*` selectors; use `add-page` for the details and check each page in light and dark. Routing moves to TanStack Router (BL-407, a warning in 0.5.0, an error from 0.6.0): see the next section.
   - **5xx Worker**: `authenticateAccessRequest` on every handler, `ACCESS_TEAM_DOMAIN` set to `https://team.cloudflareaccess.com`, observability on, the required scripts, the CSP `_headers` file (web).
   - **6xx Alchemy**: stack named `id`, stage `prod`. A live stack on another stage only warns; moving it is a state migration, so leave it and tell the person. Declare every Access application the Worker sits behind. Where hand-made apps exist, declare them with `declareAccessApps` and `adopt(true)` by domain with their live `aud`, so the plan adopts them and creates nothing; a test that the spec `aud` equals `ACCESS_AUD` guards drift. Confirm with `vp run infra:plan`: it must show no replace or delete of an existing resource.
   - **7xx delivery** (0.4.0, migrating from Wrangler): `pnpm exec cf migrate --dry-run`, then `cf migrate` in the Worker's folder; resolve every `TODO(@cloudflare)` (Durable Object `exports`, D1 `migrations_dir` goes to the `--dir` flag of `cf d1 migrations apply`, the `previews` block becomes the `ctx.isPreview` branch with preview-only resources and `APP_ENV=preview`); keep `name`, class, resource and route names as they are. Then delete `wrangler.jsonc`, drop the `wrangler` dependency and scripts, use `cf dev`, `cf build`, `cf deploy`, `cf previews deploy` and `preview-verify`, take `cf` from the catalog, gitignore `.cloudflare/`, and run `vp run cf:types` before type checks (BL-701 to BL-705).
4. Set `baseline.version` in `service.yaml` to the release you aligned to. Update `README`/`AGENTS.md` pointers if they name old paths.
5. Run `vp run ready`. Re-run the checker.
6. Hand over: the plan output, the manual rule (BL-706) with how you checked it, anything left as a warning and why, and the operator steps (deploy, migrations).

## Move to TanStack Router (BL-407)

For an app that picks its page from `window.location.pathname` (a path map plus a `switch` or `lazy` imports in one shell file). The template app shows the result: `apps/web/src/routes`, `router.tsx`, `lib/navigation.ts`, `lib/app-state.tsx`, `lib/router-link.tsx`.

1. Add `@tanstack/react-router` (dependency) and `@tanstack/router-plugin` (devDependency) as `catalog:`; the vendored baseline catalog has the pins. Add `tanstackRouter({ target: "react", autoCodeSplitting: true })` from `@tanstack/router-plugin/vite` to `vite.config.ts` before `react()`.
2. Write the path map down: one row per page with `path`, `key`, `title`, `description`, `section`. Each row becomes one file in `src/routes`: `/` is `index.tsx`, `/kumo/structure` is `kumo.structure.tsx`, a section's own page is `kumo.index.tsx`, a dynamic segment is `$id`. Delete the row's `lazy` import: the plugin splits the chunk.
3. Each route file is `createFileRoute("<path>")({ staticData: { page: { title, description, section } }, component })`. The component renders the existing page component; data the shell used to pass down moves to a context provider read with a hook (`lib/app-state.tsx`).
4. The shell becomes `routes/__root.tsx`: `createRootRoute({ component, notFoundComponent })`, the same `AppFrame`, `<Outlet />` where the `switch` was, and the heading from the deepest match's `staticData.page`. Replace `window.location.pathname` with `useRouterState({ select: (state) => state.location.pathname })`. Move the navigation arrays to `lib/navigation.ts`.
5. `main.tsx` renders `<RouterProvider router={router} />` from `router.tsx` (`createRouter({ routeTree, defaultPreload: "intent" })` and the `Register` declaration). Pass `renderLink={renderRouterLink}` to `AppFrame` and `SectionSubnav` so links navigate without a reload. Keep `assets.not_found_handling` at `single-page-application` and `/api/*` in `run_worker_first`.
6. Turn state kept in `useState` that should survive a reload or be shareable (tabs, filters) into typed search parameters with `validateSearch` (Zod, `.catch(default)`).
7. Run the app once (`vp run dev` or the build) so `routeTree.gen.ts` is written; commit it and add it to the formatter and linter ignore lists. Check every old path still loads, including a deep link and a 404, and that `baseline-check` no longer reports BL-407.

An app on React Router framework mode (inbox) moves in its own change: replace route modules with file routes, loaders with fetches in the page, and drop the SSR build.

## In a monorepo that vendors the baseline

The packages come from `tools/baseline`, pinned in `baseline.lock.json`. Never edit a vendored package. When the baseline blocks you or looks wrong, stop and report the kit defect with the rule id, file and a minimal reproduction; the fix lands in `secretcity/secretcity-dev-kit` and arrives with the next `vp run baseline:sync -- --ref <tag>` (see `release-baseline`). Run the checker with `--repo-root` set to the monorepo root.

## Done when

- `vp run ready` passes and `baseline-check` reports 0 errors; warnings are listed with reasons.
- For an app made from the kit, `vp run kit:upstream-check` passed before and after the update, and `kit-app.json` `kit.tag` names the release taken.
- `vp run infra:plan` shows no change to existing resource names, ids or Access applications.
- The never-rename list is untouched (check the diff for those names).

## Never

- Never rename anything on the list above, or edit an applied migration.
- Never edit vendored baseline packages or baseline migrations.
- Never edit a kit file in an app that takes kit releases, and never detach to get past a failure.
- Never deploy or change Access outside the stack.
