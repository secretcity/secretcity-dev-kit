---
type: decision
description: "The choices behind the design standard in docs/design-system.md, and where the kit's implementation departs from the drawings the standard started from."
status: accepted
date: 2026-11-13
deciders: [maintainer]
supersedes: []
tags: [decision, design-system]
---

# Design system choices

## Context

[`docs/design-system.md`](../docs/design-system.md) says what the standard is. This record keeps why, so a later change can say what it supersedes. The choices date from 13 November 2026 unless marked.

## Decision

| #   | Choice                              | What was chosen                                                                                                                                                                                      |
| --- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Badges                              | Rounded pills in the heading font. A hard square box with code text is an anti-pattern                                                                                                               |
| 2   | One palette, no app accent          | The standard data colours, blue for a single series. Health and status words are consolidated into badges                                                                                            |
| 3   | Severity colour                     | Strict green, yellow, red for health. Severity starts at the danger red. A scale where every step is good starts at green                                                                            |
| 4   | "Needs you"                         | Keeps the theme red, as a badge only                                                                                                                                                                 |
| 5   | The light theme                     | A soft ground with content on white                                                                                                                                                                  |
| 6   | The frame and the panel's sizes     | Uniform 64px header and footer rows. The assistant panel is 57px closed and 520px open, and frames the assistant's origin                                                                            |
| 7   | The panel's resting state           | Closed, and it remembers                                                                                                                                                                             |
| 8   | The dark theme's ground             | `#000000`                                                                                                                                                                                            |
| 9   | Standard forms and icons            | Standard forms for an asset (linked to the asset register), a measured value and a time. Phosphor for the interface, a product's own icon only where the app may use it                              |
| 10  | A greyscale palette                 | Ruled out: steps of grey alone cannot carry status or data                                                                                                                                           |
| 11  | Grey is never emphasis              | A grey, outlined or solid-ink badge must not emphasise information. Information is blue, change is violet, and the outline is only for absence and P4. Added and removed text is never green and red |
| 12  | `data-1` and direction              | `data-1` is blue. Direction is green and red with a sign                                                                                                                                             |
| 13  | Pattern surfaces (28 Nov 2026)      | The kit app shows pattern surfaces with neutral sample data, as the reference for new screens                                                                                                        |
| 14  | Series order beside health (28 Nov) | Blue, orange, pink, plum (`data-1`, `data-2`, `data-5`, `data-13`). Green, yellow and red are never series colours                                                                                   |
| 15  | The primary button (28 Nov)         | Solid black in light, white in dark. The theme red is for "needs you" only. Validation errors and destructive buttons take the critical status colour                                                |
| 16  | Themes shipped (28 Nov)             | Two presets, `secretcity` (the default) and `kumo`, each in system, light and dark. Every pattern page works in all six                                                                              |

## Where the kit departs from the drawings

The standard was drawn from stand-in values. Where the kit differs:

| What                  | The drawings                        | The kit                                                                             | Why                                                                                        |
| --------------------- | ----------------------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| A fourth health value | Healthy, Degraded, Down             | `unknown` too, an outline with a muted dot                                          | A thing not yet checked is none of the three; it is a state of absence                     |
| Good-scale step 1     | White text on `data-good`           | Dark text (`data-on-fill`), 5.90 to 1                                               | White on that green is 3.35 to 1 and fails the 4.5 to 1 minimum                            |
| Dark chrome           | `#0a0a0a`, a step off the ground    | `#000000`, the ground's colour                                                      | Choice 8. Header, footer and rail rows are set apart only by the `line` hairline           |
| Ink and dark values   | Stand-in greys                      | The design system's own: `#0a0a0a`, `#595959`; dark `#f5f5f5`, `#a6a6a6`, `#2e2e2e` | The drawings stood in for the tokens; the tokens did not change                            |
| Tints                 | `color-mix` at 14, 22 or 24 percent | Fixed values computed from the same mix on `surface`                                | A token is one value per mode, and the contrast test can check it                          |
| The panel's source    | The assistant's "pop-out page"      | The root of the assistant's origin                                                  | The setting is an origin, so the policy and the frame name the same thing                  |
| Asset rows            | A grid                              | An HTML table with a fixed health column                                            | A table keeps columns aligned by construction and reads as a table to assistive technology |
| Theme red in one view | Once                                | Can be twice: a page's "Needs you" and the closed rail's count                      | Both are "needs you". The rail's count shows only when the assistant reports one           |

## Consequences

- The theme red is applied to the defined core elements (the brand mark, the active navigation marker, "needs you") and never to data or a button.
- A change to any row above is a new record that supersedes this one.
