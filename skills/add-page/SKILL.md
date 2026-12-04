---
name: add-page
description: Adds a UI page or component to a web app using the AppFrame, Kumo and the secretcity.dev design tokens, and checks it visually. Use when asked for a new screen, form, table, dashboard or chart. Not for apps with their own UI copy (use align-app first).
---

# Add a page

Pages are Kumo components in the `@secretcity/ui` frame, styled by tokens. This skill is the procedure. The rules for colour, badges, icons, voice and accessibility are in [`ui-guidelines`](../ui-guidelines/SKILL.md); the pages to copy are listed in [`use-pattern-pages`](../use-pattern-pages/SKILL.md). The baseline rules are BL-401 to BL-407 (BL-407: routing is TanStack Router).

## Procedure

1. Load `use-pattern-pages`, pick the nearest pattern page and copy it. Do not invent a layout.
2. Create `apps/web/src/pages/<name>-page.tsx` exporting one component, and a `.test.tsx` beside it for behaviour (loading, empty, error, submit).
3. Add the route as a file in `apps/web/src/routes/`, named for its path: `reports.tsx` is `/reports`, `reports.monthly.tsx` is `/reports/monthly`, `reports.index.tsx` is the section's own page. Copy `apps/web/src/routes/admin.users.tsx`: `createFileRoute("/reports/monthly")({ staticData: { page: pageFor("/reports/monthly") }, validateSearch?, component })`. The page's title, description, section and frame live once in `apps/web/src/lib/site-map.ts`; add its entry there. The root layout reads `staticData.page` for the heading and the document title, so the shell needs no edit.
4. The rail, top bar, footer and guides side navigation are derived from the site map, so the entry in step 3 is the link; add the page's icon in `apps/web/src/lib/navigation.ts` only when it belongs in the rail. A page with `markdown: true` in its entry ships its Markdown edition in `apps/web/public/<path>.md` (H2 headings equal to the page's sections; a test holds them) and you run `vp run agent-docs:generate`. A test fails when a route file and a site-map entry disagree, and `preview:verify` in `apps/web/package.json` lists the site map's paths. Link between pages with `AppLinkButton` from `apps/web/src/lib/router-link.tsx`, not a hand-written `href`.
5. Keep filters and tabs in typed search parameters with a Zod `validateSearch` (`.catch(default)`), read with `Route.useSearch()`. Read the person and settings with `useAppState()`.
6. Build the page from Kumo components, `@secretcity/ui` wrappers and token utilities, following `ui-guidelines`. Give every list, table and page that can be empty an `EmptyState`.
7. Load assets from the app itself: the policy in `apps/web/public/_headers` allows same-origin scripts, styles and fonts only.
8. `routeTree.gen.ts` regenerates on `vp run dev` or `vp run build`; commit it.
9. Check visually with `vp run dev`: open the page in light and dark, at narrow and wide widths, beside the pattern page you copied.
10. A page that needs data gets an API route in `apps/web/worker/entry.ts` behind `authenticateAccessRequest` (from `@secretcity/app-worker`). Scope every D1 query by the request's deployment key and check the app role for admin actions. Tests sit beside the code (`*.test.ts`).
11. Run `vp run ready`.

## Done when

- `vp run ready` passes (it includes `baseline-check` BL-401 to BL-407 and the token and brand checks).
- The page looks right in light and dark, and you name the pages you compared against.
- Empty, loading and error states exist and are tested.

## Never

- Never add a colour literal, a shadow, a gradient or a radius above `radius-md`.
- Never restyle Kumo with selectors; follow `kumo-packaging` instead.
- Never edit `packages/ui` for one app's page, or the generated token files (`vp run tokens:generate` writes them).
- Never use the theme red on data or a button.
