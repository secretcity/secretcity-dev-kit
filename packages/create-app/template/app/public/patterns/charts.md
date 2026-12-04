---
title: Charts
description: One form per question. Single measures in the first data colour, categories in the order beside health, states in health colours.
path: /patterns/charts
section: Patterns
source:
  - apps/web/src/pages/patterns-charts-page.tsx
  - apps/web/src/pages/pattern-parts.tsx
  - packages/ui/src/viz-charts.tsx
skill: use-pattern-pages
---

# Charts

One form per question. Single measures in the first data colour, categories in the order beside health, states in health colours.

Copy: `apps/web/src/pages/patterns-charts-page.tsx`; the sample data is `apps/web/src/lib/pattern-samples.ts`.

Components from `@secretcity/ui`: `LineChart`, `BarChart`, `RankedBars`, `DonutChart`, `SplitBar`, `UsageMeter`, `HealthBadge`, `AbsentBadge`, `dataTip`, `SINGLE_SERIES_COLOUR`, `seriesColour`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Single measure: `data-1`. Categories: `seriesColour` order. States: health colours.

## Line with a target

`LineChart` with a `target`: p95 latency over 24 hours, the target a dashed ink line, not a colour.

## Several series

Daily requests by region: three categories in the first three slots of the order beside health.

## Area

`LineChart` with `area`: throughput over 24 hours, a 12% wash under one line in `data-1`.

## Stacked area

Items by source over 30 days: parts of a whole.

## Bars over time

`BarChart`: items processed per day for a month.

## Ranked bars

`RankedBars`: requests by service, sorted, labelled, one colour.

## Stacked bars

`BarChart` stacked: items by source per hour, totals on hover.

## Small multiples

One panel per service on one scale with a dashed target; a state badge only where something needs a look.

## Share

`DonutChart`: five slices at most, the rest as Other in grey.

## Meters

`UsageMeter`: healthy, degraded and critical by threshold, with ticks where the colour changes.

## Outcome split

`SplitBar`: completed, retried, failed. These are states, so they take health colours.

## Detail on hover

The popover anatomy every chart uses, built with `dataTip`.
