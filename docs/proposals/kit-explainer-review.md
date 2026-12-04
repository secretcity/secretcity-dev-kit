# Review: the kit explainer redesign

The close review of branch `core/kit-explainer-redesign` (Task C of the redesign), with a downstream overlay's dashboard-style theme drawn over the same pages. Each pass is a swarm of reviewers, each taking a slice of pages or one concern. They look at the running app in local development and at the source, report findings with file and line, and fix nothing. The findings are triaged here, the real ones fixed, and the next pass looks at what changed. The review stops when a pass finds nothing above nit.

Severity: **blocker** (broken, inaccessible or wrong), **major** (a clearly visible defect or rule break), **minor** (a small inconsistency), **nit** (taste).

## Setup

- Core kit at `http://localhost:5173` (`vp run dev`, theme `secretcity`). The overlay's theme branch with this branch merged in a local-only worktree at `http://localhost:5174` (the dashboard theme). That merge is never committed to the theme branch: `kit:overlay-check` refuses an overlay that changes kit files.
- Screenshots: 18 pages, widths 1280, 768 and 375, light and dark, reduced motion. Pass 1 found that both frames scroll inside their own container, so a browser's full-page capture shows only the first screen; reviewers took full-height captures of their own, and the tool was fixed for pass 2.
- Screenshot folders: `~/projects/kit-worktrees/screenshots/c1/` (pass 1) and `c2/` (pass 2), outside the repository.

## Pass 1 (4 December 2026)

Eight reviewers: Home; the guides; overview, charts and status; tables, detail and flows; building blocks, profile and admin; accessibility on every page; the agent-readable layer; the dashboard theme's fidelity.

Totals: 2 blockers, 31 majors, about 60 minors, 12 nits. Everything above nit was fixed or is listed below as accepted or as a core-kit option. Most of the visual findings were already in the pattern pages at `v1.3.0`; they are fixed here because the redesign puts those pages in front of every reader.

### Blockers

| Finding                                                                                                             | Where                            | Fix                                                                                 |
| ------------------------------------------------------------------------------------------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------- |
| The site frame has no skip link and no `#main` target; the app frame has both                                       | `packages/ui/src/site-frame.tsx` | Skip link and `main#main` in the site frame, as in the app frame                    |
| `dataTip()` makes every chart mark, strip cell and map mark a nameless tab stop: 271 on the overview, 239 on charts | `packages/ui/src/data-tip.tsx`   | One tab stop per group of marks, arrow keys within it, each mark named from its tip |

### Majors, by area

| Area                      | Findings                                                                                                                                                                                                                                                     | Fix                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Home                      | "Each is checked by a baseline rule" overstates BL-703, BL-705 and BL-706, which live in `docs/delivery.md`; the delivery chain says "Healthy" for a process step and puts five plain items in the tab order; at 375 the chain breaks into a two-column grid | Honest "checked by" column with manual checks named; station words for each step; the chain stacks as a numbered list at narrow widths     |
| Home                      | Nine copy buttons all named "Copy", result not announced                                                                                                                                                                                                     | `CodeBlock` takes a label: "Copy <prompt>", with a live status                                                                             |
| Charts (all pages)        | Y-axis labels overprinted by lines, areas and bars; area-chart ticks round to uneven steps (15, 11, 8, 4 GB)                                                                                                                                                 | Labels get a gutter and a surface halo; ticks on nice steps                                                                                |
| Overview                  | Inactive figure label fails contrast (3.42:1, 2.88:1 under the dash theme)                                                                                                                                                                                   | No opacity on muted text                                                                                                                   |
| Tables                    | Filter placeholder fails contrast (3.74:1); the table is wider than its card at 1280 and hides a column; its scroll region cannot be reached by keyboard                                                                                                     | Placeholder in muted ink; columns fit; the scroll region is a named, focusable region                                                      |
| Detail                    | Four figures in a three-column grid leave one alone; bar-chart axis labels hidden                                                                                                                                                                            | Grid of four; chart fix above                                                                                                              |
| Flows                     | The stages card stretches to the globe card's height with a blank block; the map is small in a wide card and unreadable at 375                                                                                                                               | Cards keep their own height; the map fills its card                                                                                        |
| Status and charts         | The lead and the page note say the same thing; the period switch says 30 days over 90-day content and does nothing; Service H has a blank row                                                                                                                | Notes cut; the switch only where it matches the data; an absent row is drawn as absent                                                     |
| App frame at 375          | The Markdown buttons push the page title to "Over…"                                                                                                                                                                                                          | Icon buttons with labels below 640px                                                                                                       |
| Building blocks and admin | Errors drawn as a red series on the Kumo chart; every admin page repeats its title three times; an empty state's h2 inside a section's h2; switch target 36 by 18 px                                                                                         | A series colour; one title; empty-state heading level; the whole row is the switch's target                                                |
| Guides                    | Image placeholders shipped as content; two "Theme colours" sections on the colour page; colour copy names "red" where a theme's accent is orange; bare Kumo token swatches                                                                                   | Real figures; one section; copy from the theme's declared colour uses; swatches with their meaning                                         |
| Agent layer               | Every guide edition carries one identical component list; the same rule bullets copied into every edition                                                                                                                                                    | Each edition lists what its page uses; rules link to `docs/design-system.md` and `skills/ui-guidelines/SKILL.md` instead of repeating them |
| Dashboard theme           | Page headings hard-coded at 44 and 32 px, weight 800, so a theme cannot set them                                                                                                                                                                             | Headings use the type tokens (`text-hero`, `text-h1`, `text-h2`)                                                                           |

### Accepted, not changed

- Every starter prompt ends with the same two sentences (run `vp run ready`, never deploy or merge). Each prompt is copied alone, so each carries the rules it needs.
- A critical posture banner keeps `role="alert"`: it is the component's contract for a live critical state; the pattern page shows it as an app would.
- The two stacked bars on the admin pages (section tabs, then in-page tabs) are the kit's two levels of navigation; the inner tab that repeated "Theme" is renamed.

### Core-kit options found by the dashboard theme

The overlay's dashboard theme cannot reach these, and an overlay may not edit kit files, so each is an option for the kit to add. Added on this branch: the data-palette test reads the selected theme; page headings use type tokens. Listed for a later release:

| Gap                                                                                                                            | Kit file                                                                                 | Option                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Chart categories beside health are fixed to slots 1, 2, 5 and 13                                                               | `packages/ui/src/chart-series.ts`                                                        | A theme-declared slot list in `tokens.json`                                    |
| Radius tokens are named by value; overrides force square cards and controls                                                    | `packages/ui/src/secretcity-overrides.css`                                               | Role-named radii (`radius-card`, `radius-control`) and a `cards.square` option |
| `box-shadow: none` on everything                                                                                               | `packages/ui/src/secretcity-overrides.css`                                               | A floating-layer shadow token                                                  |
| Focus ring width and offset fixed                                                                                              | `packages/ui/src/secretcity-overrides.css`                                               | Focus width and offset tokens                                                  |
| Header height, rail width, nav row and table row heights fixed                                                                 | `packages/ui/src/app-frame.tsx`, `primary-sidebar.tsx`, `asset-table.tsx`                | Shell metrics in `tokens.json` `layout`                                        |
| Nav type fixed in the overrides                                                                                                | `packages/ui/src/secretcity-overrides.css`                                               | A nav type token                                                               |
| No slot for an account switcher or breadcrumbs in the header                                                                   | `packages/ui/src/app-frame.tsx`                                                          | A `headerStart` slot and a `breadcrumbs` prop                                  |
| No page header with a primary action                                                                                           | `packages/ui`                                                                            | A `PageHeader` component                                                       |
| Segmented control, switch and tab shapes forced to square ink                                                                  | `packages/ui/src/secretcity-overrides.css`                                               | Control shape tokens                                                           |
| The accent token is named `red`, and the docs call it "the theme red"; under a theme with an orange accent the words are wrong | `packages/ui/design-system/tokens.json`, `docs/design-system.md`, `skills/ui-guidelines` | A role-named alias (`accent`) and "the accent" in the docs                     |

## Pass 2 (4 December 2026)

Four reviewers: Home and the guides; the six pattern pages; building blocks, admin and the app frame at 375 and 768; and one cross-cutting pass over accessibility on all 18 pages, the agent layer and the dashboard theme. Screenshots were full height this time.

Confirmed fixed from pass 1: both blockers (skip link on every page; tab stops per chart group down from 271 to 11 on the overview and from 239 to 14 on charts, each mark named), every contrast failure (0 issues on 18 pages, both modes, both themes), the honest rules table, the delivery chain, named copy buttons, the table that fits its card, the admin titles, the colour page's single section, the image placeholders, and Copy as Markdown (byte-for-byte equal to the file).

Totals: 0 blockers, 13 majors, about 40 minors. Three majors were regressions from pass-1 fixes.

| Major                                                                                  | Where                                         | Fix in pass 3                                                                                          |
| -------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| The axis-label halo now hides the first bars and points (regression)                   | `packages/ui/src/viz-charts.tsx`              | Labels move into a gutter outside the plot; no halo                                                    |
| A wrapped stepper still leaves a connector at the line end                             | `packages/ui/src/viz-status.tsx`              | Steps in one row of equal columns, a list when narrow                                                  |
| The outcome split drops "Failed" and names every row "Outcome"                         | `packages/ui/src/viz-charts.tsx`              | All parts; the row's own title                                                                         |
| The inverse meter reads "22% free in use" with the wrong thresholds                    | `packages/ui/src/viz-charts.tsx`              | Words and thresholds for `badWhen="low"`                                                               |
| The flows map became a clipped scroll region (regression)                              | `apps/web/src/pages/patterns-flows-page.tsx`  | The map fits its card at every width; labels off at narrow widths, the region list carries the figures |
| Globe labels collide and run off the card; "192.0k" against the standard "192k"        | `patterns-flows-page.tsx`, `dotted-globe.tsx` | Label sides and the compact standard form                                                              |
| Card rows end at different heights after pass 1's top alignment                        | the pattern pages                             | Rows stretch to one height (the dashboard rule); cards re-paired where one held much less              |
| A named thing collapses to 0 px at 768; the asset table hides columns from 375 to 1024 | `components-page.tsx`, `asset-table.tsx`      | Names keep their width; the table drops to fewer columns in a narrow container                         |
| Swatch token names split mid-word (regression)                                         | `colour-page.tsx`                             | Break only at hyphens                                                                                  |
| Guide copy names series colours ("blue, orange, pink, plum") that a theme may not draw | `guides-pages.tsx`, `colour-page.tsx`         | Name the slots, not the colours                                                                        |
| Guide h2 and h3 sizes hard-coded in the prose styles, so a theme's h2 outranks its h1  | `packages/ui/src/secretcity-viz.css`          | Prose headings use the type tokens                                                                     |

Accepted in pass 2: the overview's 30-day status strips beside "last 24 hours" figures (different measures, each labelled); a footer column with one link; per-row outcome bars as one tab stop each (each row is its own figure); "Region west" sample names.

## Pass 3 (4 December 2026)

Three reviewers: Home and the guides; the six pattern pages; building blocks, admin and an accessibility re-run on all 18 pages. The dashboard-theme server hung on a stale dependency cache after the branch was merged into it while running, so this pass judged the dashboard theme from source only; pass 4 re-checks it live.

Confirmed fixed from pass 2: the label gutter (no label covers a mark), the stepper, the outcome split on the charts page, the flows map fitting its card, the globe labels and their standard form, the removed period switch, named strips, the heatmap's number form, the named-thing width, the admin table's region, the Kumo switch and chart name, the profile label, the assistant page's heading order, and every pass-2 accessibility item (0 contrast issues on 18 pages, one h1, no skipped levels, no page-level scroll at 375).

Totals: 0 blockers, 9 majors, about 20 minors.

| Major                                                                                              | Fix in pass 4                                  |
| -------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| The inverse meter reads "22% free free" (regression)                                               | One "free"                                     |
| The pipeline's connectors no longer join its nodes at 1280 after a source was removed (regression) | Restore the layout the component was drawn for |
| The services table is still 46 px wider than its card at 1280                                      | Fewer, tighter columns                         |
| The share card on the charts page has a blank lower half                                           | Re-paired                                      |
| Small multiples: the target label crosses the line, and the panels have no titles                  | Label clear of data; a title per panel         |
| The colour guide's Family column mixes families with example badges                                | Family as text, examples in their own column   |
| A figure tile inside a do-and-don't card (card in card)                                            | The figure without its own border              |
| Guide copy still names hues ("blue trend", "violet says")                                          | Name the token or role, not the hue            |
| The asset table still clips at 375                                                                 | Folds fully                                    |

## Pass 4 (4 December 2026)

Four reviewers: Home and the guides; the six pattern pages; building blocks, admin and an accessibility re-run on all 18 pages; and, live this time, the app under the dashboard theme on its 10 main pages.

Confirmed fixed from pass 3: all nine majors (the meter's wording, the pipeline, the services table at 1280, the chart-card pairing, the small-multiple titles, the colour table's Family column, the card in card, the hue words in the guides, the asset table at 375). The accessibility re-run is clean: one h1 and no skipped levels on every page, 0 contrast failures in light and dark under both themes, no page-level scroll at 375, a working skip link, named controls and scroll regions, and one tab stop per chart group with arrow keys inside. Under the dashboard theme no element is stuck in the other mode's colours and no default-theme colour leaks through.

Totals: 0 blockers, 5 majors, about 12 minors.

| Major                                                                                                                  | Fix in pass 5                                                                                                                  |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| The line chart's inline target label sits on the line at its peak                                                      | The legend names the target; the label is off the plot (`target.inline: false`), and the detail page's chart likewise          |
| Home: the agent links (`/llms.txt`, `/llms-full.txt`, `/index.md`) look like plain text                                | Link colour and underline, as prose links; both lists in the code font                                                         |
| Home: "The 18 pages of this app are listed in the footer" is false (the footer lists 14)                               | The count comes from the footer's own columns                                                                                  |
| Home: pattern cards leave a blank block between figure and title                                                       | Each figure centred in a well of equal height per row; the map thumbnail narrowed; the odd last card spans both columns at 768 |
| Under another theme the colour guide says the primary button is the inverse colour (the dashboard theme makes it blue) | Inverse is "solid fills that flip with the mode, such as the default theme's primary button"                                   |

Minors fixed with them: health colours named by role (healthy, degraded, critical) rather than hue; the BL-705 line; `data-1` no longer breaks at its hyphen; small multiples titled with their measure, and the target sentence matches what they do; the table's separators stay with the item that follows; the editions list only the components their pages use.

Accepted in pass 4:

- "The theme red" stays as the kit's name for the `red` token; the theme-neutral alias is in the core-kit options table.
- The colour table scrolls inside its named region at 375 rather than folding: four columns of reference need their width.
- The editions keep each page's h2 outline, not its h3s; the agent-docs check holds the h2s.
- Chart groups on the charts pages carry no group label; every mark in them is named, and a group label needs a change inside the chart components.
- The pipeline's consumer dots sit at the far end of each cell, as in the sources row.

## Pass 5 (4 December 2026)

Two reviewers on the seven pages pass 4 changed (Home, the colour and charts guides, and the charts, tables, flows and detail patterns): one under the default theme, one live under the dashboard theme.

Confirmed fixed from pass 4: all five majors, under both themes. Live checks are clean: one h1 and no skipped levels, 0 contrast failures in light and dark at 1280 and 375 under both themes, no page-level scroll at 375, prose links in the link colour with an underline, and no element stuck in the other mode's colours.

Totals: 0 blockers, 1 major, 9 minors.

| Major                                                                                                                                                                     | Fix in pass 6                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Flows at 768: the region and globe lists split into two columns by the viewport's width, but the rail leaves the content about 420 px, so names, rates and badges overlap | Both grids key off the content column (`@2xl`, `@3xl` container queries), as the frame asks |

Minors fixed with it: the services table's region is its own line (no stray separator); names in the region table and the small multiples no longer break; the colour table's primary-button cell is short again ("inverse, on-inverse (default theme)"); the meter's spoken threshold says "degraded" and "critical", not "yellow" and "red"; the footer says "neutral chrome", not "black and white"; the detail edition says "the primary button", not "solid ink".

Accepted in pass 5:

- Short figures on Home sit centred in a well of the row's height; a well is the figure's frame, not blank space.
- The Home h1 names the kit the page explains ("secretcity dev kit") under every theme; the app name in the header comes from the brand.

## Pass 6 (4 December 2026)

One reviewer on the five pages pass 5 changed (flows, tables, charts, the colour guide, detail), under both themes, at 375, 768, 900, 1024 and 1280 in light and dark.

Confirmed fixed from pass 5: the flows major under both themes (single column at 768 and 900, two columns from 1024, the globe beside its list at 1280) and every pass-5 minor. Live checks are clean: one h1 and no skipped levels, no page-level scroll at any of the five widths, 0 contrast failures in light and dark under both themes.

Totals: 0 blockers, 0 majors, 3 minors, 1 nit.

Minors, fixed in pass 7: token lists in the colour table broke at a hyphen (each token now stays whole); short figures in the do-and-don't cards sat at the top of a tall well (now centred, as on Home); one sample service's two-word description wrapped and made its row taller (shortened). The nit (the flows stages table scrolls in its region at 768) is the accepted narrow-table pattern.

## Pass 7 (4 December 2026)

One reviewer on the two pages pass 6 changed (the colour guide and the tables pattern), under both themes, at 375, 768, 1024 and 1280 in light and dark.

Confirmed fixed from pass 6: all three minors. Every token in the colour table stays on one line at every width; the do-and-don't figures sit centred in their wells; all 12 services rows are the same height at every width under both themes. Live checks are clean: one h1, no skipped levels, no page-level scroll, 0 contrast failures.

Totals: 0 blockers, 0 majors, 0 minors, 2 nits (a chart's own top padding makes its centred figure look slightly low; a three-series legend wraps to two lines under the dashboard theme).

The review stops here: this pass found nothing above nit.
