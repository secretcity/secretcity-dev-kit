---
name: ui-guidelines
description: The rules every screen in a kit app follows - where colour comes from, which badge to use, the standard forms for names, numbers and times, icons, voice and accessibility. Use when writing or reviewing any UI, choosing a colour, a badge or an icon, wording a button or an error, or checking a page for contrast and keyboard use. Not for the procedure of adding a page (use add-page), not for changing the tokens or brand (use design-system-theme), not for Kumo's overrides (use kumo-packaging).
summary: Colour, badges, icons, names, voice
---

# UI guidelines

The rules, in the order you meet them. Each links the section of [`docs/design-system.md`](../../docs/design-system.md) that holds the detail and the reasons. The baseline rules that enforce them are BL-401 to BL-406. To see the rules applied, use the recipes in [`docs/ui-patterns.md`](../../docs/ui-patterns.md); the colour reference is on https://kit.secretcity.dev/colour and the components on https://kit.secretcity.dev/components.

## Colour

1. Take each element's colour from one place: the table in [Colour](../../docs/design-system.md#colour).
2. Spend the theme red once per view, on the one thing that needs the person. The tile's full stop and the active navigation marker do not count. When two things want red, one takes `ink`.
3. Keep the theme red off data and off buttons: no series, bar, meter, spark line, heat cell, health or severity badge, and no red button. The one `primary` button is solid black in light and white in dark.
4. A validation error or a destructive action is the critical status colour: `text-data-critical-text` under the field, `data-critical` on its edge. A negative money figure is `text-data-critical-text` with a minus sign.
5. Style with token utilities (`bg-surface`, `text-ink-muted`, `border-line-strong`, `text-h2`). No hex, `rgb()` or `hsl()` literal (BL-402), no `!important`, no `.kumo-*` selector (BL-405), no second theme, no shadow or gradient, no radius above `radius-md`.

## Linked readings

Use `ReadingFrame`, `ReadingList` and `ReadingStatus` for a linked investigation. Blue marks selection. Status uses a word and icon with its own tone. The wordmark keeps both words in ink and only its dot in red, even on hover. Keep full touch targets when desktop rows are compact.

## Charts

1. One series, a meter or a spark line is `SINGLE_SERIES_COLOUR` (`data-1`, blue).
2. Several series take `seriesColour(i)`: blue, orange, pink, plum. Green, yellow and red are never a series; past four, use small multiples or fold the tail into Other.
3. Canvas charts take `palette` from `@secretcity/ui`, never Kumo's `ChartPalette`. SVG and CSS use `fill-data-3` style utilities.
4. Every mark carries `dataTip(...)`. Axis text and legends stay in `ink` or `ink-muted`. Two or more series get a legend and a table view.

Detail: [Data displays](../../docs/design-system.md#data-displays).

## Badges and pills

Outside the reading status above, anything that labels, counts, ranks or states a condition is a badge, drawn by a typed wrapper from `@secretcity/ui`. Never pick a badge colour and never import Kumo's `Badge` (BL-405).

| What it says                    | Wrapper                                                                  | Colour                                      |
| ------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------- |
| Good or bad now                 | `HealthBadge`                                                            | green, yellow, red, with a dot and the word |
| How bad                         | `SeverityBadge`                                                          | red, orange, yellow, outline                |
| A version, stage, count or kind | `VersionBadge`, `LifecycleBadge`, `CountBadge`, `KindBadge`, `InfoBadge` | blue                                        |
| New, edited, on trial           | `ChangeBadge`                                                            | violet                                      |
| Nothing yet                     | `AbsentBadge`                                                            | outline in muted text                       |
| Waits on the person             | `NeedsYouBadge`                                                          | the view's one red                          |

Grey, outlined or solid-ink badges never carry information. An identifier such as a work key is plain `code` text with no box. Detail: [Badges](../../docs/design-system.md#badges).

## Standard forms

A named thing is an `AssetRef`, a number a `Value`, a length of time a `Duration`, a time a `Time`. A table or list of asset rows is an `AssetTable`; never lay a row out by hand. Detail: [Standard forms](../../docs/design-system.md#standard-forms).

## Icons

Phosphor at the `regular` weight, in ink, at 16, 20 or 24px, with a text label unless the meaning is already on screen (BL-404). Icon-only buttons have an `aria-label` and a tooltip; decorative icons are `aria-hidden`. Vendor and product marks come through `AssetRef` or `AssetIcon` and are never recoloured. Detail: [Iconography](../../docs/design-system.md#iconography).

## Voice

Sentence case everywhere. Buttons are verbs. No emoji, no exclamation marks, no hype words. An error names the problem and the fix. Say "you" for the person, `secretcity` in lowercase. Detail: [Voice](../../docs/design-system.md#voice).

## States and accessibility

- Every list, table or page that can be empty uses `EmptyState`: a title saying what is missing, a description saying what to do, one action. Loading reads "Loading…" in `ink-muted`.
- Labels sit above fields. Validate on submit and on blur, and move focus to the first invalid field.
- One `main`, headings in order, status told in words and icons beside colour, every control reachable by keyboard with the focus ring visible, targets at least 24px.
- Text needs 4.5 to 1 contrast and meaningful graphics 3 to 1; the token pairs already meet this, so use tokens rather than mixing your own.

Detail: [Accessibility](../../docs/design-system.md#accessibility).

## Done when

- Every colour on the page traces to a token, a wrapper or `palette`, and you can name where each comes from.
- The page shows one theme red at most, and none on data or a button.
- `vp run ready` passes (BL-401 to BL-406 run inside it).

## Never

- Never put the theme red on data, a button, a heading or a card border.
- Never use grey or ink to carry information the reader came for.
- Never restyle Kumo with selectors, or edit `packages/ui` to suit one app's page.
