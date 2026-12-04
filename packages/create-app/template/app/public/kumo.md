---
title: Kumo components
description: "Kumo in place, themed by the kit: structure, navigation, components, and graphics and metrics, and the regression check for an upgrade."
path: /kumo
section: Building blocks
source:
  - apps/web/src/pages/kumo-page.tsx
  - apps/web/src/pages/kumo-structure-page.tsx
  - apps/web/src/pages/kumo-navigation-page.tsx
  - apps/web/src/pages/kumo-components-page.tsx
  - apps/web/src/pages/kumo-metrics-page.tsx
  - docs/kumo.md
skill: kumo-packaging
---

# Kumo components

Kumo in place, themed by the kit: structure, navigation, components, and graphics and metrics, and the regression check for an upgrade.

Copy: the section you need from `apps/web/src/pages/kumo-structure-page.tsx`, `kumo-navigation-page.tsx`, `kumo-components-page.tsx` or `kumo-metrics-page.tsx`; the packaging rules are in `docs/kumo.md`.

Components from `@secretcity/ui`: `KindBadge`, `HealthBadge`, `SeverityBadge`, `InfoBadge`, `ChangeBadge`, `AbsentBadge`, `EmptyState`, `CodeBlock`, `palette`.

From Kumo: `Grid`, `GridItem`, `Flow`, `LayerCard`, `Breadcrumbs`, `Tabs`, `Button`, `Input`, `Select`, `Switch`, `Table`, `TimeseriesChart`, `ChartPalette`, `Meter`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Kumo is themed, not restyled: no `!important` and no `.kumo-*` selectors outside `@secretcity/ui` (BL-405).
- After a Kumo upgrade, check this page in light and dark, in both themes.

## Structure

`Grid`, `GridItem`, `LayerCard` and `Flow`: the layout pieces.

## Navigation

`Breadcrumbs` and `Tabs`.

## Components

`Button`, `Input`, `Select`, `Switch`, `Table`, with the kit's badges, `EmptyState` and `CodeBlock` beside them.

## Graphics and metrics

`TimeseriesChart`, `ChartPalette` and `Meter`, with the kit's `palette`.
