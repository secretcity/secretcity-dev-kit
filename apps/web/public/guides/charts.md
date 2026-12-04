---
title: Choosing a chart
description: Start from the reader’s question, not from the data.
path: /guides/charts
section: Guides
source:
  - apps/web/src/pages/guides-pages.tsx
  - packages/ui/src/viz-charts.tsx
  - packages/ui/src/chart-series.ts
skill: ui-guidelines
---

# Choosing a chart

Start from the reader’s question, not from the data.

Copy: `apps/web/src/pages/guides-pages.tsx` (`GuideChoosingAChartPage`); the charts themselves are in `apps/web/src/pages/patterns-charts-page.tsx`.

Components from `@secretcity/ui`: `DocsLayout`, `LineChart`, `SINGLE_SERIES_COLOUR`, `SERIES_BESIDE_HEALTH`, `seriesColour`, `dataTip`, `Callout`, `CodeBlock`, `Pager`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- A single measure is drawn in `SINGLE_SERIES_COLOUR` (`data-1`); never a health colour.
- Categories take the order beside health, `SERIES_BESIDE_HEALTH`, read with `seriesColour(index)`. The health colours are never series colours.
- Every chart carries a popover built from the same data as its mark, and reads without hovering.

## Start from the question

Most surfaces ask one of six questions. Change over time: a line, or an area for one volume. Which is biggest: ranked horizontal bars, not a pie. What makes up the total: stacked bars or area, a donut for five parts or fewer. Is each one within its limit: small multiples with a dashed target. When is it busy: a heat grid in the sequential ramp. Is it up: a status line and strip, not a line chart of 0 and 1.

## One series, one colour

One measure is `data-1` with a 12% wash under the line. A target is a dashed ink line; its value is written at the end, or in the legend or caption when the panel is small. Several series (two to four on one chart) take `seriesColour(index)`; label lines directly where there is room, and keep a series' colour the same on every chart of the page.

## Detail on hover

Build the popover from the same data as the mark, as a title and one or two points, with `dataTip` and the `tip` prop of the chart.

## Before you ship

Check that the title says what the chart shows and over what period, that every colour means something, that it can be read without hovering, and that it holds at 375 pixels with no sideways scroll. See every chart in `/patterns/charts`.
