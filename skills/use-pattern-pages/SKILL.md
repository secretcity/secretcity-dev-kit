---
name: use-pattern-pages
description: Finds the kit's pattern page nearest to what you are building, copies it, and checks your page against it in light and dark. Use when drawing any screen, dashboard, chart, table, detail view, form, content page or shell piece, and again when you check your result. Not for the colour and badge rules (use ui-guidelines), not for the steps of adding a route and test (use add-page), not for Kumo overrides (use kumo-packaging).
---

# Use the pattern pages

The kit's own pages are the patterns. They are built from `@secretcity/ui` with neutral sample data from `apps/web/src/lib/pattern-samples.ts` (Service A to M, regions by compass point). Copy the nearest one and replace the sample; do not invent a layout. The full table is [Pattern surfaces](../../docs/design-system.md#pattern-surfaces).

## Procedure

1. Name what you are building in one phrase: a dashboard, a chart, a table, a detail view, a status board, a form, a content page, the shell.
2. Pick the nearest page from the lists below and read its page file and its route file.
3. Copy the page file to `apps/web/src/pages/<name>-page.tsx`, keep the structure, and replace the sample data and words with yours. Keep the components; do not rebuild them by hand.
4. Run the app with `vp run dev` and open the pattern page beside yours.
5. Compare in light and dark, at a narrow and a wide width: spacing, heading levels, badge tones, chart colours, empty state.

## App frame patterns

| Building                                                                 | Open                           | Page file                                             |
| ------------------------------------------------------------------------ | ------------------------------ | ----------------------------------------------------- |
| Overview dashboard with needs-you strip and figures                      | `/patterns`                    | `apps/web/src/pages/patterns-overview-page.tsx`       |
| Charts: line, bars, donut, meters, small multiples                       | `/patterns/charts`             | `apps/web/src/pages/patterns-charts-page.tsx`         |
| Status lines, activity grid, timeline, stepper                           | `/patterns/status`             | `apps/web/src/pages/patterns-status-page.tsx`         |
| Dense sortable table with filter and sparklines                          | `/patterns/services`           | `apps/web/src/pages/patterns-services-page.tsx`       |
| Map with flows, station chain                                            | `/patterns/flows`              | `apps/web/src/pages/patterns-flows-page.tsx`          |
| Detail view with header, figures, history                                | `/patterns/services/service-a` | `apps/web/src/pages/patterns-service-detail-page.tsx` |
| Every badge, the standard forms, a form with validation, the asset table | `/components`                  | `apps/web/src/pages/components-page.tsx`              |

## Kumo and shell patterns

| Building                                | Open               | Page file                                     |
| --------------------------------------- | ------------------ | --------------------------------------------- |
| Actions, status, forms, tables          | `/kumo/components` | `apps/web/src/pages/kumo-components-page.tsx` |
| Grids and cards                         | `/kumo/structure`  | `apps/web/src/pages/kumo-structure-page.tsx`  |
| Tabs, breadcrumbs, menus                | `/kumo/navigation` | `apps/web/src/pages/kumo-navigation-page.tsx` |
| Metrics and charts on Kumo              | `/kumo/metrics`    | `apps/web/src/pages/kumo-metrics-page.tsx`    |
| Shell, avatars, `EmptyState`, `Callout` | `/shell`           | `apps/web/src/pages/shell-page.tsx`           |
| Admin tabs and settings                 | `/admin/theme`     | `apps/web/src/pages/admin-theme-page.tsx`     |

## Site frame patterns

Reading pages (top to bottom) use `SiteFrame` and `DocsLayout`, chosen with `staticData.page.frame: "site"` in the route. Never mix both frames on one page.

| Building                                         | Open      | Page file                             |
| ------------------------------------------------ | --------- | ------------------------------------- |
| Landing page with hero map                       | `/`       | `apps/web/src/pages/landing-page.tsx` |
| Guide section and sub-pages with side navigation | `/guides` | `apps/web/src/pages/guides-pages.tsx` |
| Colour reference                                 | `/colour` | `apps/web/src/pages/colour-page.tsx`  |

Routes sit in `apps/web/src/routes`, one file per path (`patterns.charts.tsx` is `/patterns/charts`).

## Done when

- You can name the pattern page you copied and the pages you compared against, in light and dark.
- Your page uses the same components as the pattern for the same job, not a hand-made equivalent.
- Empty, loading and error states match the pattern's.

## Never

- Never invent a layout when a pattern covers the job; ask whether a pattern can be extended first.
- Never leave pattern sample data (Service A, the compass-point regions) in a real page.
- Never edit a pattern page to suit your app; copy it.
