---
title: Data display
description: Show the summary first and keep the detail one step away.
path: /guides/data-display
section: Guides
source:
  - apps/web/src/pages/guides-pages.tsx
skill: ui-guidelines
---

# Data display

Show the summary first and keep the detail one step away.

Copy: `apps/web/src/pages/guides-pages.tsx` (`GuideDataDisplayPage`).

Components from `@secretcity/ui`: `DocsLayout`, `HealthBadge`, `VersionBadge`, `CountBadge`, `AbsentBadge`, `Callout`, `StatusStrip`, `CodeBlock`, `Pager`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Summary first: anything that needs a person at the top, then at most one posture banner, then up to six figure tiles, then the hero visual, then the groups.
- A state is always a badge from `@secretcity/ui` (`HealthBadge`, `VersionBadge`, `CountBadge`, `AbsentBadge`); never style a span.
- Show a dash when there is no reading, never a zero.

## Summary first

The first screen groups and summarises, so a reader sees in five seconds whether anything needs them. Row-level detail belongs on its own page or below the fold; a popover bridges the two with one or two points, never a table.

## Numbers and units

Figures use tabular numerals so columns line up, with the unit beside the figure, smaller and muted. Round to what a reader can act on, show a dash for no reading, and write times in 24 hours, local, with the zone once per page. Use `Value`, `Duration` and `Time` from `@secretcity/ui` (see `/patterns/components`).

## States and badges

A state is a rounded badge with a dot: healthy, degraded and critical, with an outline badge for no data. Counts, versions and stages are information badges; changes take the change colour. The guide's table maps what you show to the pattern and colour. In code, render `HealthBadge` and `VersionBadge` rather than a styled element.

## Popovers

A popover is built from the same data as the mark it explains and is written as a title and one or two points. Use `dataTip` from `@secretcity/ui`.
