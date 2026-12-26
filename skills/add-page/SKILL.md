---
name: add-page
description: Adds a UI page or component to a web app using the AppFrame, Kumo and the secretcity.dev design tokens, and checks it visually. Use when asked for a new screen, form, table, dashboard or chart. Not for apps with their own UI copy (use align-app first).
summary: Add a screen, form, table or chart
---

# Add a page

Pages are Kumo components in the `@secretcity/ui` frame, styled by tokens. This skill is the procedure. The rules for colour, badges, icons, voice and accessibility are in [`ui-guidelines`](../ui-guidelines/SKILL.md); the eight copy-ready recipes are in [`docs/ui-patterns.md`](../../docs/ui-patterns.md), and the full pages are on https://kit.secretcity.dev, found with [`use-pattern-pages`](../use-pattern-pages/SKILL.md). The baseline rules are BL-401 to BL-407 (BL-407: routing is TanStack Router).

## Procedure

1. Read the app design note, then choose one pinned recipe in `docs/ui-patterns.md`. For a linked plot, list and detail use recipe 9 and the `use-pattern-pages` skill.
2. Create `apps/web/src/app/pages/<name>-page.tsx` exporting one component, and a `.test.tsx` beside it for behaviour (loading, empty, error, submit). `apps/web/src/app/` is the app's; `apps/web/src/pages/` is the kit's, so never add to it.
3. Add the route as a file in `apps/web/src/routes/`, named for its path: `reports.tsx` is `/reports`, `reports.monthly.tsx` is `/reports/monthly`, `reports.index.tsx` is the section's own page. Copy `apps/web/src/routes/admin.users.tsx`: `createFileRoute("/reports/monthly")({ staticData: { page: { title, description, section? } }, validateSearch?, component })`. The root layout reads `staticData.page` for the heading and the document title, so the shell needs no edit.
4. Add the link to `apps/web/src/app/navigation.ts` (`appNavigation`: a group of primary items; a page under a section goes in that section's own sub-navigation). Never edit `apps/web/src/lib/navigation.ts`: it is the kit's. Link between pages with `AppLinkButton` from `apps/web/src/lib/router-link.tsx`, not a hand-written `href`.
5. Keep filters and tabs in typed search parameters with a Zod `validateSearch` (`.catch(default)`), read with `Route.useSearch()`. Read the person and settings with `useAppState()`.
6. Build the page from Kumo components, `@secretcity/ui` wrappers and token utilities, following `ui-guidelines`. Give every list, table and page that can be empty an `EmptyState`.
7. Load assets from the app itself: the policy in `apps/web/public/_headers` allows same-origin scripts, styles and fonts only.
8. `routeTree.gen.ts` regenerates on `vp run dev` or `vp run build`; commit it.
9. Check visually with `vp run dev`: open the page in light and dark, at narrow and wide widths, beside the pattern's page on https://kit.secretcity.dev.
10. A page that needs data gets an API route in `apps/web/worker/app/routes.ts` (`appRoutes`), which the kit calls after sign-in and the role check; it needs no edit to `apps/web/worker/entry.ts`. Scope every D1 query by the request's deployment key and check the app role for admin actions. Tests sit beside the code (`*.test.ts`).
11. Run `vp run kit:upstream-check`, then `vp run ready`.

## Stay upgradable

The app keeps taking kit releases, so a page lands only in files the app owns (`kit-app.json` `paths`): the route in `apps/web/src/routes/`, the rest in `apps/web/src/app/`, styles in `apps/web/src/app/app.css`. Never edit a kit file; [`docs/upgrades.md`](../../docs/upgrades.md) says where each change goes. The kit's own routes (`__root`, `profile`, `admin.*`) stay the kit's. If the page needs a kit file changed (a new frame feature, a kit component), choose in this order: **take it to the kit** and propose the option; **ask the person**; or **detach, only with their express approval** in conversation and their agreement that the app becomes standalone with no further kit updates: `vp run kit:detach -- --approved-by "<their name>" --reason "<one line>"`. Never detach on your own judgement or to make a check pass.

## Done when

- `vp run ready` passes (it includes `baseline-check` BL-401 to BL-407, the token and brand checks, and `kit:upstream-check`).
- The page looks right in light and dark, and you name the pages you compared against.
- Empty, loading and error states exist and are tested.

## Never

- Never add a colour literal, a shadow, a gradient or a radius above `radius-md`.
- Never restyle Kumo with selectors; follow `kumo-packaging` instead.
- Never edit `packages/ui` for one app's page, or the generated token files (`vp run tokens:generate` writes them).
- Never edit a kit file, widen `kit-app.json` `paths`, or detach to make a check pass.
- Never use the theme red on data or a button.
