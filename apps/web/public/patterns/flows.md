---
title: Flows and map
description: "Where things are and how they move: a map for place, a pipeline for sequence."
path: /patterns/flows
section: Patterns
source:
  - apps/web/src/pages/patterns-flows-page.tsx
  - packages/ui/src/place-map.tsx
  - packages/ui/src/pipeline-flow.tsx
  - packages/ui/src/dotted-globe.tsx
skill: use-pattern-pages
---

# Flows and map

Where things are and how they move: a map for place, a pipeline for sequence.

Copy: `apps/web/src/pages/patterns-flows-page.tsx`; the sample data is `apps/web/src/lib/pattern-samples.ts`.

Components from `@secretcity/ui`: `PlaceMap`, `DottedGlobe`, `PipelineFlow`, `HealthBadge`, `stateColour`, `compactFigure`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Motion carries meaning: a beam moves while things flow and stands still when they do not, and it respects reduced motion.

## Regions

`PlaceMap`: places as marks sized by volume, a hub as a diamond.

## Pipeline

`PipelineFlow`: from source to reader, each source flowing into intake by its share of the volume; what fails a check drops below the ring.

## Globe

`DottedGlobe`: where requests land, a bubble's area its volume; it turns slowly and stops under the pointer.

## Stages

The same flow as a table, for exact figures.
