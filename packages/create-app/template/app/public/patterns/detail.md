---
title: Detail view
description: "One thing in depth: its state, figures, latency against target, the rollout, 90 days and its history."
path: /patterns/detail
section: Patterns
source:
  - apps/web/src/pages/patterns-detail-page.tsx
  - apps/web/src/pages/pattern-parts.tsx
skill: use-pattern-pages
---

# Detail view

One thing in depth: its state, figures, latency against target, the rollout, 90 days and its history.

Copy: `apps/web/src/pages/patterns-detail-page.tsx`; the sample data is `apps/web/src/lib/pattern-samples.ts`.

Components from `@secretcity/ui`: `Breadcrumbs`, `StatTile`, `LineChart`, `BarChart`, `UsageMeter`, `StatusStrip`, `Stepper`, `Timeline`, `TextAdded`, `TextRemoved`, `HealthBadge`, `InfoBadge`, `ChangeBadge`, `VersionBadge`, `SINGLE_SERIES_COLOUR`.

From Kumo: `Button`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Changes take the change colour; progress is information, not a health state; the primary action is the primary button.

## Service A

The header: breadcrumbs, the name, its state, `VersionBadge` and `ChangeBadge`, the primary action, then figure tiles (`StatTile`).

## Latency

`LineChart` over 24 hours: p95 solid and p50 dashed in the same colour, one measure in two cuts, against a target.

## Rollout of v5

`Stepper` and `UsageMeter` with the share on the new version; changes in the change colour, and `TextAdded` and `TextRemoved` for what the change does.

## Requests per day

`BarChart`: requests per day for a month.

## Last 90 days

`StatusStrip`: one cell per day.

## History

`Timeline`: what happened and when, with who or where, each marker coloured by its kind.

## Facts

A definition list of the thing's facts.
