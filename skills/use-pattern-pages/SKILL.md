---
name: use-pattern-pages
description: Finds the kit's pattern page nearest to what you are building, copies it, and checks your page against it in light and dark. Use when drawing any screen, dashboard, chart, table, detail view, form, content page or shell piece, and again when you check your result. Not for the colour and badge rules (use ui-guidelines), not for the steps of adding a route and test (use add-page), not for Kumo overrides (use kumo-packaging).
summary: Draw any screen from a pattern page
---

# Use the pattern pages

The kit's patterns are on its reference site, https://kit.secretcity.dev, which always shows the latest release. An app made from the kit does not carry that site, so you read it online. Start with the eight copy-ready recipes in [`docs/ui-patterns.md`](../../docs/ui-patterns.md); the tables below cover everything else. The source link in each row is pinned to the release tag stated in that doc, so it matches the site. The pages use neutral sample data (Service A to M, regions by compass point): copy the structure and replace the sample. The full table is [Pattern surfaces](../../docs/design-system.md#pattern-surfaces).

## Procedure

1. Name what you are building in one phrase: a dashboard, a chart, a table, a detail view, a status board, a form, a content page, the shell.
2. Check `docs/ui-patterns.md` for a recipe. If none fits, pick the nearest page from the tables below and open it on the site.
3. Read the page's source through the pinned link, copy its structure into `apps/web/src/app/pages/<name>-page.tsx` (the app's folder; `apps/web/src/pages/` is the kit's), and replace the sample data and words with yours. Keep the components; do not rebuild them by hand. Leave out helpers that only the reference site has.
4. Open the pattern's page on the site beside your page in the app.
5. Compare in light and dark, at a narrow and a wide width: spacing, heading levels, badge tones, chart colours, empty state.

## App frame patterns

| Building                                                                 | Page on the site                                       | Source, pinned to the release                                                                                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview dashboard with needs-you strip and figures                      | https://kit.secretcity.dev/patterns                    | [patterns-overview-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/patterns-overview-page.tsx)             |
| Charts: line, bars, donut, meters, small multiples                       | https://kit.secretcity.dev/patterns/charts             | [patterns-charts-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/patterns-charts-page.tsx)                 |
| Status lines, activity grid, timeline, stepper                           | https://kit.secretcity.dev/patterns/status             | [patterns-status-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/patterns-status-page.tsx)                 |
| Dense sortable table with filter and sparklines                          | https://kit.secretcity.dev/patterns/services           | [patterns-services-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/patterns-services-page.tsx)             |
| Map with flows, station chain                                            | https://kit.secretcity.dev/patterns/flows              | [patterns-flows-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/patterns-flows-page.tsx)                   |
| Detail view with header, figures, history                                | https://kit.secretcity.dev/patterns/services/service-a | [patterns-service-detail-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/patterns-service-detail-page.tsx) |
| Every badge, the standard forms, a form with validation, the asset table | https://kit.secretcity.dev/components                  | [components-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/components-page.tsx)                           |

## Kumo and shell patterns

| Building                                | Page on the site                           | Source, pinned to the release                                                                                                              |
| --------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Actions, status, forms, tables          | https://kit.secretcity.dev/kumo/components | [kumo-components-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/kumo-components-page.tsx) |
| Grids and cards                         | https://kit.secretcity.dev/kumo/structure  | [kumo-structure-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/kumo-structure-page.tsx)   |
| Tabs, breadcrumbs, menus                | https://kit.secretcity.dev/kumo/navigation | [kumo-navigation-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/kumo-navigation-page.tsx) |
| Metrics and charts on Kumo              | https://kit.secretcity.dev/kumo/metrics    | [kumo-metrics-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/kumo-metrics-page.tsx)       |
| Shell, avatars, `EmptyState`, `Callout` | https://kit.secretcity.dev/shell           | [shell-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/shell-page.tsx)                     |

The starter app's own admin pages (`apps/web/src/pages/admin-theme-page.tsx`) show settings tabs inside an app.

## Site frame patterns

Reading pages (top to bottom) use `SiteFrame` and `DocsLayout`, chosen with `staticData.page.frame: "site"` in the route. The reference site's root route, [`__root.tsx`](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/routes/__root.tsx), shows the frame switch; an app that wants a reading page copies that branch into its own root. Never mix both frames on one page.

| Building                                         | Page on the site                  | Source, pinned to the release                                                                                              |
| ------------------------------------------------ | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Landing page with hero map                       | https://kit.secretcity.dev/       | [landing-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/landing-page.tsx) |
| Guide section and sub-pages with side navigation | https://kit.secretcity.dev/guides | [guides-pages.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/guides-pages.tsx) |
| Colour reference                                 | https://kit.secretcity.dev/colour | [colour-page.tsx](https://github.com/secretcity/secretcity-dev-kit/blob/v2.0.0/apps/reference/src/pages/colour-page.tsx)   |

## Done when

- You can name the pattern page you copied and the pages you compared against, in light and dark.
- Your page uses the same components as the pattern for the same job, not a hand-made equivalent.
- Empty, loading and error states match the pattern's.

## Never

- Never invent a layout when a pattern covers the job; ask whether a pattern can be extended first.
- Never leave pattern sample data (Service A, the compass-point regions) in a real page.
- Never edit a pattern page to suit your app; copy it.
