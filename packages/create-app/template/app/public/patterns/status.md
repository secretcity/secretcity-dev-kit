---
title: Status
description: "Line status: one row per thing, its state in a badge, its history in a strip; hourly states, activity, a timeline and a lifecycle."
path: /patterns/status
section: Patterns
source:
  - apps/web/src/pages/patterns-status-page.tsx
  - apps/web/src/pages/pattern-parts.tsx
  - packages/ui/src/viz-status.tsx
skill: use-pattern-pages
---

# Status

Line status: one row per thing, its state in a badge, its history in a strip; hourly states, activity, a timeline and a lifecycle.

Copy: `apps/web/src/pages/patterns-status-page.tsx`; the sample data is `apps/web/src/lib/pattern-samples.ts`.

Components from `@secretcity/ui`: `StatusLines`, `HealthBadge`, `AbsentBadge`, `PostureBanner`, `Sparkline`, `HeatGrid`, `RampLegend`, `Stepper`, `Timeline`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- State colours only on states; activity intensity uses the sequential ramp.

## Status lines

`StatusLines`: 90 days, one cell per day; hover or focus a cell for the day.

## Hourly state

`HeatGrid`: today, one cell per hour, state colours only.

## Activity

`HeatGrid` in the sequential ramp with `RampLegend`: items processed by hour over 7 days.

## Lifecycle

`Stepper`: where a thing is in its lifecycle.

## Timeline

`Timeline`: today's events, the marker colour saying what kind of event it is.
