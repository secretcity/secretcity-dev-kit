---
title: Components
description: Every badge kind, the standard forms, a form with validation and the asset table, on neutral sample data.
path: /patterns/components
section: Building blocks
source:
  - apps/web/src/pages/components-page.tsx
  - apps/web/src/lib/pattern-samples.ts
skill: use-pattern-pages
---

# Components

Every badge kind, the standard forms, a form with validation and the asset table, on neutral sample data.

Copy: `apps/web/src/pages/components-page.tsx`.

Components from `@secretcity/ui`: `HealthBadge`, `SeverityBadge`, `LifecycleBadge`, `GoodScaleBadge`, `InfoBadge`, `VersionBadge`, `VersionChange`, `ChangeBadge`, `NeedsYouBadge`, `CountBadge`, `AbsentBadge`, `KindBadge`, `TextAdded`, `TextRemoved`, `ChangedBlock`, `AssetTable`, `AssetRef`, `Value`, `Duration`, `Time`, `HEALTH_VALUES`, `SEVERITY_VALUES`, `LIFECYCLE_VALUES`, `FrameSettingsProvider`, `useFrameSettings`.

From Kumo: `Button`, `Input`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Every state or count is a badge from `@secretcity/ui`; a name, a number and a time use the standard forms.
- On submit each form problem shows under its field in the critical status colour, never the theme red.

## Badges

Every state and count is a rounded badge; its colour says what kind of fact it is: `HealthBadge`, `SeverityBadge`, `LifecycleBadge`, `NeedsYouBadge`, `InfoBadge`, `KindBadge`, `VersionBadge`, `ChangeBadge`, `CountBadge`, `GoodScaleBadge` and `AbsentBadge`.

## Standard forms

One form for a named thing (`AssetRef`), a number (`Value`, `Duration`) and a time (`Time`), used everywhere.

## Form with validation

Labels above fields, with the problems shown under each field on submit. The check is `validateServiceForm`.

## Asset table

`AssetTable`: health in a fixed centred column, the thing, its priority if it has an issue, then values and the time.
