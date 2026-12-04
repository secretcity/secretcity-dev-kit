---
title: Tables
description: "Tables: dense, sortable and calm. Colour only where a row needs a look."
path: /patterns/tables
section: Patterns
source:
  - apps/web/src/pages/patterns-tables-page.tsx
  - apps/web/src/pages/pattern-parts.tsx
skill: use-pattern-pages
---

# Tables

Tables: dense, sortable and calm. Colour only where a row needs a look.

Copy: `apps/web/src/pages/patterns-tables-page.tsx`; the sample data is `apps/web/src/lib/pattern-samples.ts`.

Components from `@secretcity/ui`: `EmptyState`, `HealthBadge`, `InfoBadge`, `ChangeBadge`, `VersionBadge`, `VersionChange`, `Sparkline`, `SplitBar`, `compactFigure`, `dataTip`.

From Kumo: `Button`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Sort by choosing a heading; the state sits in a fixed centred column; colour only where a row needs a look.

## Services

A dense, sortable table: state in a centred column, `Sparkline` inline, `VersionBadge` and `VersionChange` for versions, `EmptyState` when a filter matches nothing. The sort and filter helpers are `sortServices` and `filterServices`.

## Response time by region

A quiet table of readings in milliseconds: a dot only where a reading needs a look, the healthy majority left plain.
