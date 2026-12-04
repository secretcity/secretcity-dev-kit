---
title: Colour
description: "Theme colours against the information palette: every token with its meaning, the scales, where each colour goes, and do and don't."
path: /guides/colour
section: Guides
source:
  - apps/web/src/pages/colour-page.tsx
  - packages/ui/src/color-tokens.ts
  - packages/ui/src/tokens.css
  - docs/design-system.md
skill: ui-guidelines
---

# Colour

Theme colours against the information palette: every token with its meaning, the scales, where each colour goes, and do and don't.

Copy: `apps/web/src/pages/colour-page.tsx`; the token values are in `packages/ui/src/color-tokens.ts`, generated from the theme's `tokens.json` by `vp run tokens:generate`.

Components from `@secretcity/ui`: `COLOR_TOKENS`, `SINGLE_SERIES_COLOUR`, `SERIES_BESIDE_HEALTH`, `seriesColour`, `RampLegend`, `HealthBadge`, `SeverityBadge`, `NeedsYouBadge`, `ChangeBadge`, `VersionBadge`, `VersionChange`, `AbsentBadge`, `TextAdded`, `TextRemoved`, `LineChart`, `BarChart`, `dataTip`, `Pager`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Change a colour at its source, the theme's `tokens.json`, then run `vp run tokens:generate`.
- Health is healthy (`data-good`), degraded (`data-warning`) and critical (`data-critical`), for things that have a state and for validation errors. The serious step (`data-serious`) is the severity and priority step, not a health state.
- The theme red marks what needs a person, once per view, and never colours data.

## Theme colours

The chrome: ground, surface, chrome, line, strong line, ink, muted ink, inverse and the accent, the theme's own colour kept for what needs a person. Light puts content on the brightest layer; dark keeps a black ground. `inverse` is for solid fills that flip with the mode, such as the default theme's primary button (black in light, white in dark); a theme may give the primary button its own colour.

## Health

Healthy (`data-good`), degraded (`data-warning`) and critical (`data-critical`) for things that have a state; serious (`data-serious`) sits between them as the priority step. Critical is not the theme's accent. Each has a wash for banners and badges.

## Information, change and absence

The information colour (`info`) is for counts, versions and stages; `data-1` is a single series. The change colour (`change`) is for what is new or changed. Grey is absence: nothing recorded.

## Categories and scales

Categories take the order beside health (`SERIES_BESIDE_HEALTH`, `seriesColour`); the sequential ramp (`data-seq-blue`, `rampStep`, `RampLegend`) shows intensity.

## Where each colour goes

A table of element, colour family (plain text), an example drawn from the kit, and tokens. Find the element you are drawing and take its tokens.

## Kumo semantic tokens

Kumo's own semantic tokens are mapped onto the kit's, so a Kumo component follows the theme. The page shows each token; `docs/kumo.md` explains how Kumo is themed.

## Do and don’t

Do colour by meaning, keep one series in `data-1`, and check contrast in light and dark. Don't use red for data, a health colour as a category, or a colour literal. Three pairs set what to avoid beside what to do (grey for a real measure, health colours as categories, the health colours for busy and quiet); four more cards show what to do.
