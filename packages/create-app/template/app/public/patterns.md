---
title: Overview
description: "Everything at a glance: what needs you, the overall state, six figures, the map, then the groups. Detail is one click or one hover away. The data is a neutral sample."
path: /patterns
section: Patterns
source:
  - apps/web/src/pages/patterns-overview-page.tsx
  - apps/web/src/lib/pattern-samples.ts
  - apps/web/src/pages/pattern-parts.tsx
skill: use-pattern-pages
---

# Overview

Everything at a glance: what needs you, the overall state, six figures, the map, then the groups. Detail is one click or one hover away. The data is a neutral sample.

Copy: `apps/web/src/pages/patterns-overview-page.tsx`; the sample data is `apps/web/src/lib/pattern-samples.ts`.

Components from `@secretcity/ui`: `StatTile`, `NeedsYouStrip`, `PriorityStrip`, `PostureBanner`, `StatusLines`, `PlaceMap`, `LineChart`, `BarChart`, `RankedBars`, `DonutChart`, `SeverityBadge`, `SINGLE_SERIES_COLOUR`, `seriesColour`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Order the page: what needs a person, one posture banner if the state is not healthy, up to six figure tiles, the map, then groups.

## Throughput by region

`PlaceMap` of the regions beside the requests figure, a `LineChart` over 24 hours and one row per region with its state.

## Service status

`StatusLines`: one row per service with its state in a badge and its last days in a strip. An outline means no data.

## Items by source, by hour

`BarChart`, stacked: categories take the order beside health, never the health colours.

## Busiest services

`RankedBars`: requests in the last 24 hours, one series, one colour: `data-1`.

## Open issues

`PriorityStrip` and `SeverityBadge`: open issues by priority, P1 in the danger red, stepping down.

## Share of requests by service

A donut of the last 24 hours: five slices at most, the rest as Other.
