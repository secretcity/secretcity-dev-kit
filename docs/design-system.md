# Design system

<!-- summary: Colour, type, spacing and tokens -->

Every app built from the kit uses the secretcity.dev design system: black, white and one red on the interface, a fixed palette on data, and green, yellow and red for health. This page is the full spec as it applies to an app, and where each rule lives in code. Token values come from the selected theme's `tokens.json`, the kit's own being [`packages/ui/themes/secretcity/tokens.json`](../packages/ui/themes/secretcity/tokens.json); the tables under [Tokens](#tokens) are generated from it, so they cannot drift. [Themes](#themes) says how another theme is added. [`kumo.md`](kumo.md) covers how Kumo's components are brought into line. The baseline rules that enforce this page are `BL-304`, `BL-401` to `BL-406` and `BL-505` in [`baseline.md`](baseline.md). [Decisions](#decisions) lists what was chosen.

## Principles

| Principle             | Rule                                                                                                                                         |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| One red               | The theme red marks the brand, the active navigation marker and "needs you". Once per view, never on data and never on a button               |
| Square, except badges | Cards, tables, inputs and buttons: nothing rounder than `radius-md`. A badge is a pill, and the one exception. A square boxed code label is an anti-pattern |
| Flat                  | No shadows and no gradients; separate things with a `line` hairline or one step of surface                                                   |
| Quiet                 | The interface is ink on neutral surfaces; data takes the data palette; health is green, yellow or red; a badge of information is blue and of change violet. No other hues |
| Content on white      | In light the page is a soft ground and content sits on white. In dark content sits on the lighter surface                                    |
| Plain                 | Sentence case, left-aligned, no emoji, no exclamation marks                                                                                  |
| Light and dark        | Every view works in both; the tokens flip, the markup does not                                                                               |

## Colour

The theme is on the chrome; the data palette is on the data. Each element takes its colour from one place.

| Element                                                                                   | Colour comes from                  | Notes                                                                                                                              |
| ----------------------------------------------------------------------------------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Brand mark, the active navigation marker, "needs you"                                      | The theme red (`red`, `red-text`)  | One red per view. Never a fill behind data, never a border around it, never a button                                               |
| The one primary action in a view                                                          | Inverse (`inverse`, `on-inverse`)  | Solid black with white text in light, solid white with black text in dark                            |
| A validation error, a destructive action                                                  | Critical (`data-critical`, `data-critical-text`) | The critical status colour, never the theme red                                                                       |
| Text, the selected item, tabs, toggles, borders                                           | Ink and the neutral surfaces       | A selected tab is ink, not a colour. Grey and ink are never a badge on information                                                 |
| Information in a badge: a version, a stage, a count, a kind, a lifecycle                  | Blue (`info`, `info-wash`)         | A tint for what is; solid for the one that is current or in use                                                                    |
| Change: new, edited, on trial; added and removed text                                     | Violet (`change`, `change-wash`)   | Never green and red, which mean health                                                                                             |
| A single series, a meter, a spark line, a tile's trend                                     | The first data colour, `data-1` blue (`SINGLE_SERIES_COLOUR`) | No app has an accent of its own                                                         |
| Several series beside health states                                                        | Blue, orange, pink, plum: `data-1`, `data-2`, `data-5`, `data-13` (`SERIES_BESIDE_HEALTH`, `seriesColour(i)`) | Green, yellow and red are never series colours. Past four, small multiples or Other |
| Health                                                                                     | Green, yellow, red (`data-good`, `data-warning`, `data-critical`) | Strict. Always a badge with a dot and a word. No other colour stands for health, and these three stand for nothing else |
| Severity                                                                                   | Red, orange, yellow, then outline (`data-critical`, `data-serious`, `data-warning`) | Starts at the danger red, because every step is bad                                        |
| A scale where every step is good                                                           | Green, fading (`data-good`, `data-good-soft`, `data-good-faint`) | Starts at green and never borrows yellow or red                                                    |
| A product mark an app has the right to use                                                 | The mark's own colours             | Identity, not state. [Iconography](#iconography)                                                                                   |

### The theme red

- Spend the theme red once per view, where the reader should look: the one thing that needs the person ("needs you").
- The tile's full stop is brand, not signal: it never counts as the view's one red. The active navigation marker is chrome and does not count either. A view with a "needs you" badge, the tile and the marker is correct.
- When two things want to be red, decide which matters and set the other in `ink`.
- Never theme red on data: no red series, bar, meter, spark line, tile trend, heat cell, health or severity badge. A fault is `data-critical`, a different red, in a badge beside the asset.
- Red is a signal, not decoration: no red backgrounds behind long text, no red borders on cards, no red headings.
- The primary button is solid inverse: black with white text in light, white with black text in dark (Kumo's `primary` variant, themed in `secretcity-theme.css`). Use one primary action per view. The theme red is never a button.
- A validation error is the critical status colour: the message under the field in `data-critical-text`, the field's edge `data-critical`. Kumo's `danger` tokens point there, so a destructive button is `data-critical` too.
- Red means two things by design, kept apart by form: a real fault is a health or severity badge beside an asset; "needs you" is one labelled badge on an action.

| Situation                                  | Do                                                                                                       | Do not                                                            |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| A form with Save, Cancel and Delete        | Save is `primary` (inverse); Cancel is `ghost`; Delete is `secondary`                                    | A red button                                                      |
| A status column of Healthy, Degraded, Down | A `HealthBadge` per row: a green, yellow or red pill with a dot and the word                             | The word in ink with an icon; a dot with no badge; theme red for Down |
| An incident's priority                     | A `SeverityBadge`: P1 red, P2 orange, P3 yellow, P4 outline                                              | A square box with code text; blue or theme red for P1             |
| Something waiting on the person            | One `NeedsYouBadge`, the view's red                                                                      | A red count on every row                                          |
| A page with a critical state               | A `PostureBanner` in the critical status colour                                                          | The theme red on a banner or a callout                            |
| A finance figure that is negative          | `text-data-critical-text` with a minus sign                                                              | Theme red on a money figure                                       |
| A link inside body text                    | `red-text` is the link colour in Kumo's `Link`; keep links few                                           | Red headings, red icons                                           |
| A chart with one series                    | `data-1`, blue                                        | The theme red, or an accent of the app's own                      |
| A chart with several series                | `seriesColour(0)` to `seriesColour(3)`: blue, orange, pink, plum                                         | Green, yellow or red as a series; the theme red as a series       |
| A price or balance line by direction       | `data-good` / `data-critical` with a sign and a label                        | Theme red, or colour without a sign                               |

## Linked readings

Use the [linked readings recipe](ui-patterns.md#9-linked-readings) when a measurement explains several records. `ReadingFrame` places evidence beside its plot, then stacks them on narrow screens. `ReadingList` takes typed rows and one selected id, filters by name and condition, and returns focus to the row after closing. The host owns the time, source, selected record, URLs, thresholds and recovery. Use `AssetTable` for asset-register rows.

The reading frame alone uses a 10px outer radius. Its inline status is a word and a matching icon without a pill, with separate roles for success, warning and failure. A missing reading is labelled explicitly. Selection uses an inset marker, a tint and `aria-current`. Keyboard focus has a separate outline. Desktop rows have a 51px minimum or 39px in compact mode. Narrow rows keep a 60px minimum. Existing palettes inherit roles from their own colours through `withReadingRoles` until they specify overrides. Keep both words of the lowercase secretcity.dev wordmark in ink on hover and at rest. Only the dot uses brand red.

## Badges

Outside the inline reading status above, anything that labels, counts, ranks or states a condition is a badge: Kumo's `Badge`, a rounded pill, in the heading font (Inter, weight 600), sentence case. A boxed square with code text is an anti-pattern: no square chip, no mono label in a box, no uppercase tag. An identifier such as a work key or a commit is plain `code` text with no box.

Grey is never emphasis. A grey, outlined or solid-ink badge on information the reader came for is an anti-pattern. A badge has one of five tones, and the tone says what kind of thing it is:

| Tone        | Colour                                                  | Says                                                                                           |
| ----------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Health      | Green, yellow, red                                      | Good or bad now. No other tone uses these                                                      |
| Severity    | Red, orange, yellow                                     | How bad, from P1 down                                                                          |
| Information | Blue (`info`, `info-wash`)                              | What is: a version, a stage, a count, a kind, a lifecycle. A tint; solid for the one that is current or in use |
| Change      | Violet (`change`, `change-wash`)                        | New, edited, on trial, not yet kept; changed text                                              |
| Absence     | An outline in muted text                                | A state of absence that should recede: Planned, Not started, none yet. And P4                  |

Neither blue nor violet is a health colour, so neither can be mistaken for good or bad. The theme red is a sixth, used once: "needs you".

Apps do not pick badge colours. `@secretcity/ui` has one typed wrapper per use, each a Kumo `Badge` with the variant and fill fixed. App code does not import Kumo's `Badge` (`BL-405`); should one appear anyway, the theme routes every one of Kumo's own fills to a tone, so a bare `Badge` is never grey or solid ink.

| Use         | Component        | Values                                   | Looks like                                                                                                                   | Rule                                                                                               |
| ----------- | ---------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Health      | `HealthBadge`    | `healthy`, `degraded`, `down`, `unknown` | A tinted pill with a solid dot and a word: green Healthy, yellow Degraded, red Down; Unknown is an outline with a muted dot  | Always green, yellow, red. Always the dot and the word; colour never carries it alone. A label may be a more exact word for the same health ("Recovering"); a word that means another health is dropped for the health's own |
| Severity    | `SeverityBadge`  | `P1` to `P4`                             | P1 `data-critical` with white text, P2 `data-serious` and P3 `data-warning` with dark text, P4 an outline                    | Starts at the danger red. The text carries the meaning; the colour orders it                       |
| Good scale  | `GoodScaleBadge` | step 1, 2 or 3, with a word              | `data-good`, then `data-good-soft`, then `data-good-faint`                                                                   | For a scale where every step is good. Starts at green and fades; never yellow or red               |
| Lifecycle   | `LifecycleBadge` | `live`, `onboarding`, `planned`          | Live is solid blue, Onboarding the blue tint, Planned an outline                                                             | Information, not health. A thing can be live and down; the two badges sit side by side             |
| Version     | `VersionBadge`, `VersionChange` | a version; `available`, `in-use`, `trial` | "v4" in the blue tint; the one in use is solid blue and says so ("v4 in use"); a trial is violet ("v5 trial"). Two versions compared are a pair with an arrow | The direction reads without colour                                                    |
| Count       | `CountBadge`     | a number, and what it counts             | The blue tint; solid for the one that leads ("32 live")                                                                      | Counts and callout numbers. Tabular figures                                                        |
| Kind        | `KindBadge`      | a word or two                            | The blue tint                                                                                                                | Kinds and tags in words: "Pull request", not "PR"                                                  |
| Stage or other fact | `InfoBadge` | a word or two                            | The blue tint; solid for the current one                                                                                     | Information the reader came for is never grey, outlined or solid ink                               |
| Change      | `ChangeBadge`    | a word or a count                        | The violet tint ("3 changes", "+41 words"); solid for what is new ("New")                                                    | Never green and red, which mean health                                                             |
| Absence     | `AbsentBadge`    | a word or two                            | An outline in muted text                                                                                                     | Only for a state that should recede: "Not started", "None yet"                                     |
| Needs you   | `NeedsYouBadge`  | none, or a count                         | The theme red with white text                                                                                                | The only badge in the theme red, and the view's one red when it shows                              |
| Identifier  | none             | `WORK-27`, a commit                      | Plain `code` text in `ink-muted`                                                                                             | No box                                                                                             |

Changes in text are violet too, through `TextAdded`, `TextRemoved` and `ChangedBlock`: added or rewritten words on the violet tint with an underline, removed words struck through in muted text, a violet bar beside a changed block, and a count badge ("3 changes"). Never green and red for added and removed text.

Yellow on white is faint as a fill (under 2 to 1), which is why a health badge is a tinted pill with a solid dot and a word, and P3 carries dark text. A yellow line or bar on a white card needs a label.

## Tokens

All values below are generated. Edit `tokens.json`, run `vp run tokens:generate`, and `vp run tokens:check` (part of `vp run ready`) fails until the tables match. Tailwind reaches the red as `brand`, `brand-hover` and `on-brand`, so Kumo's own red palette keeps working.

<!-- tokens:begin (generated by tooling/design-system/generate-tokens.mjs; do not edit) -->

#### Interface colour

| Token | Tailwind | Light | Dark | Use |
| --- | --- | --- | --- | --- |
| `reading-surface` | `reading-surface` | `#ffffff` | `#141515` | Reading list and inspector |
| `reading-plot` | `reading-plot` | `#f8f9f6` | `#191a1b` | Measurement area |
| `reading-ink` | `reading-ink` | `#171818` | `#f6f5f2` | Reading names and values |
| `reading-muted` | `reading-muted` | `#525550` | `#bac0bd` | Supporting measurement text |
| `reading-line` | `reading-line` | `#dedfda` | `#373939` | Dividers between readings |
| `reading-focus` | `reading-focus` | `#153870` | `#d9ecff` | Keyboard outline inside the dashboard |
| `reading-selected` | `reading-selected` | `#164f9f` | `#8bbbff` | Active measurement and selection marker |
| `reading-wash` | `reading-wash` | `#e4edfb` | `#122943` | Background of the selected reading |
| `reading-good` | `reading-good` | `#126449` | `#73e3ba` | Successful reading |
| `reading-warning` | `reading-warning` | `#844800` | `#ffcb80` | Slow, partial or stale reading |
| `reading-fault` | `reading-fault` | `#a21d32` | `#ff929b` | Failed reading |
| `bg` | `bg` | `#ececea` | `#000000` | The page ground, behind every card |
| `surface` | `surface` | `#ffffff` | `#111111` | Where content is: cards, panels, tables, code blocks |
| `surface-raised` | `surface-raised` | `#f6f6f4` | `#1e1e1e` | Insets on a card: table header rows, inputs, the dock's frame, hover and selected rows, inline code |
| `chrome` | `chrome` | `#f6f6f4` | `#000000` | The header, footer and rail rows of the frame |
| `line` | `line` | `#cfcfcb` | `#2e2e2e` | Hairline dividers and card edges; decorative only |
| `line-strong` | `line-strong` | `#808080` | `#808080` | The edge of every control: inputs, checkboxes, secondary buttons |
| `ink` | `ink` | `#0a0a0a` | `#f5f5f5` | Text, headings, icons |
| `ink-muted` | `ink-muted` | `#595959` | `#a6a6a6` | Secondary text, dates, captions, units, inactive navigation |
| `inverse` | `inverse` | `#000000` | `#ffffff` | The primary button (black in light, white in dark), the hub mark on a map, and the ground of the one inverted band per page. Never a badge: grey and ink are not emphasis |
| `on-inverse` | `on-inverse` | `#ffffff` | `#000000` | Text and icons on `inverse` |
| `red` | `brand` | `#eb0a00` | `#eb0a00` | The theme red as a fill: the tile's full stop, the active navigation marker, "needs you", text selection. Never on data, never a button |
| `red-hover` | `brand-hover` | `#c20000` | `#c20000` | The theme red on hover, where a red element is interactive |
| `on-red` | `on-brand` | `#ffffff` | `#ffffff` | Text on a red fill, and on a `data-critical` fill |
| `red-text` | `red-text` | `#c40000` | `#ff3b21` | Red as text under 24px: links and the focus ring. Validation errors take `data-critical-text` |
| `red-wash` | `red-wash` | `#fde9e7` | `#2b0500` | The ground of a critical callout |
| `info` | `info` | `#2468c4` | `#3987e5` | Information, solid: the badge of the one version, stage or count that is current or in use |
| `on-info` | `on-info` | `#ffffff` | `#0a0a0a` | Text on an `info` fill |
| `info-wash` | `info-wash` | `#e1ecf9` | `#1b2d44` | Information, tinted: a version, a stage, a count, a kind, a lifecycle. `data-1` at 14 percent on `surface` (24 in dark) |
| `info-text` | `info-text` | `#184f95` | `#b5d4f8` | Text on `info-wash` |
| `change` | `change` | `#6250d6` | `#8f82ec` | Change, solid: the badge of what is new; the underline of added text and the bar beside a changed block |
| `on-change` | `on-change` | `#ffffff` | `#0a0a0a` | Text on a `change` fill |
| `change-wash` | `change-wash` | `#e9e6f9` | `#2f2c46` | Change, tinted: edited, on trial, not yet kept; the ground of added text. `change` at 14 percent on `surface` (24 in dark) |
| `change-text` | `change-text` | `#4534b8` | `#d2ccfa` | Text on `change-wash` |

#### Categorical data colour

Tailwind utilities are the token name: `fill-data-3`, `text-data-good-text`.

| Token | Light | Dark |
| --- | --- | --- |
| `data-1` | `#2a78d6` | `#3987e5` |
| `data-2` | `#eb6834` | `#d95926` |
| `data-3` | `#1baf7a` | `#199e70` |
| `data-4` | `#eda100` | `#c98500` |
| `data-5` | `#e87ba4` | `#d55181` |
| `data-6` | `#008300` | `#008300` |
| `data-7` | `#6250d6` | `#9085e9` |
| `data-8` | `#e34948` | `#e66767` |
| `data-9` | `#966cd5` | `#996fd9` |
| `data-10` | `#c7710f` | `#ab5f08` |
| `data-11` | `#c378d4` | `#9e55ae` |
| `data-12` | `#909109` | `#868611` |
| `data-13` | `#a66098` | `#a45e95` |
| `data-14` | `#826c0a` | `#a08504` |
| `data-15` | `#1ab799` | `#05957c` |
| `data-16` | `#426cd8` | `#4a75e2` |

#### Status and other data colour

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `data-good` | `#0ca30c` | `#0ca30c` | Status good or gain (fills): Healthy, the first step of an all-good scale. `data-on-fill` text on it. Always with a sign, icon or word. |
| `data-warning` | `#fab219` | `#fab219` | Status warning: Degraded, P3. `data-on-fill` text on it; too faint on white to stand alone. |
| `data-serious` | `#ec835a` | `#ec835a` | Status serious: P2. `data-on-fill` text on it. |
| `data-critical` | `#d03b3b` | `#d03b3b` | Status critical or loss (fills): Down, P1. `on-red` white text on it. Distinct from the theme red. |
| `data-good-text` | `#006300` | `#0ca30c` | Gain or up as text. Pair with a plus sign or an arrow. |
| `data-critical-text` | `#b32020` | `#ff6b61` | Loss or down as text. Pair with a minus sign or an arrow. |
| `data-good-wash` | `#ddf2dd` | `#102510` | The fill of a Healthy badge: `data-good` at 14 percent on `surface`. Ink text and a `data-good` dot on it. |
| `data-warning-wash` | `#feeecc` | `#443413` | The fill of a Degraded badge: `data-warning` at 22 percent on `surface`. Ink text and a `data-warning` dot on it. |
| `data-critical-wash` | `#f8e4e4` | `#2c1717` | The fill of a Down badge: `data-critical` at 14 percent on `surface`. Ink text and a `data-critical` dot on it. |
| `data-good-soft` | `#92d692` | `#0f530f` | The second step of an all-good scale: `data-good` at 45 percent on `surface`. Ink text on it. |
| `data-good-faint` | `#d3eed3` | `#102b10` | The third step of an all-good scale: `data-good` at 18 percent on `surface`. Ink text on it. |
| `data-on-fill` | `#0a0a0a` | `#0a0a0a` | Text on a `data-good`, `data-serious` or `data-warning` fill. Dark in both modes; `data-critical` takes `on-red` white. |
| `data-other` | `#767676` | `#8f8f8f` | Other bucket, muted or no-data series. |

#### Diverging data colour

| Token | Light | Dark |
| --- | --- | --- |
| `data-div-cool-5` | `#0053a5` | `#4c9cff` |
| `data-div-cool-4` | `#2f6fbd` | `#4787d7` |
| `data-div-cool-3` | `#598bcb` | `#4273b1` |
| `data-div-cool-2` | `#81a7d9` | `#3c5f8c` |
| `data-div-cool-1` | `#a9c3e6` | `#354c69` |
| `data-div-mid` | `#e6e6e6` | `#333333` |
| `data-div-warm-1` | `#e6b3a9` | `#683d36` |
| `data-div-warm-2` | `#d98e82` | `#8b473d` |
| `data-div-warm-3` | `#ca695a` | `#af5143` |
| `data-div-warm-4` | `#b94032` | `#d45a49` |
| `data-div-warm-5` | `#a10d03` | `#fb624f` |

#### Sequential data colour

| Ramp | Mode | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `data-seq-blue-*` | light | `#eaf3fe` | `#bdd9fe` | `#8fbffd` | `#5fa4fb` | `#438ae1` | `#2c71c3` | `#1c59a0` | `#13437a` | `#102e52` |
| `data-seq-blue-*` | dark | `#102e52` | `#13437a` | `#1c59a0` | `#2c71c3` | `#438ae1` | `#5fa4fb` | `#8fbffd` | `#bdd9fe` | `#eaf3fe` |
| `data-seq-teal-*` | light | `#c9fefa` | `#98e8e2` | `#6ad0ca` | `#3db7b1` | `#129d97` | `#01827d` | `#026763` | `#004e4b` | `#023633` |
| `data-seq-teal-*` | dark | `#023633` | `#004e4b` | `#026763` | `#01827d` | `#129d97` | `#3db7b1` | `#6ad0ca` | `#98e8e2` | `#c9fefa` |
| `data-seq-violet-*` | light | `#f2f0fe` | `#d9cfff` | `#c1adff` | `#aa8cf8` | `#9271de` | `#7959c0` | `#61459e` | `#493378` | `#312451` |
| `data-seq-violet-*` | dark | `#312451` | `#493378` | `#61459e` | `#7959c0` | `#9271de` | `#aa8cf8` | `#c1adff` | `#d9cfff` | `#f2f0fe` |
| `data-seq-orange-*` | light | `#fdeee6` | `#fecaae` | `#fea36f` | `#ed813d` | `#d36614` | `#b05205` | `#8e4000` | `#6c2f00` | `#4c1f00` |
| `data-seq-orange-*` | dark | `#4c1f00` | `#6c2f00` | `#8e4000` | `#b05205` | `#d36614` | `#ed813d` | `#fea36f` | `#fecaae` | `#fdeee6` |
| `data-seq-magenta-*` | light | `#fdedf4` | `#fdc3dd` | `#ff95c9` | `#ec72b1` | `#d15697` | `#b33e7e` | `#922c65` | `#6f204c` | `#4b1834` |
| `data-seq-magenta-*` | dark | `#4b1834` | `#6f204c` | `#922c65` | `#b33e7e` | `#d15697` | `#ec72b1` | `#ff95c9` | `#fdc3dd` | `#fdedf4` |
| `data-seq-green-*` | light | `#d7fed7` | `#aaeaab` | `#84d287` | `#62ba67` | `#44a04b` | `#2b8635` | `#1a6b24` | `#11511a` | `#103714` |
| `data-seq-green-*` | dark | `#103714` | `#11511a` | `#1a6b24` | `#2b8635` | `#44a04b` | `#62ba67` | `#84d287` | `#aaeaab` | `#d7fed7` |
| `data-seq-red-*` | light | `#feedeb` | `#fec7c0` | `#ff9e93` | `#ff6d62` | `#e54d45` | `#c5332f` | `#a2201f` | `#7c1716` | `#541411` |
| `data-seq-red-*` | dark | `#541411` | `#7c1716` | `#a2201f` | `#c5332f` | `#e54d45` | `#ff6d62` | `#ff9e93` | `#fec7c0` | `#feedeb` |
| `data-seq-gray-*` | light | `#f2f2f2` | `#d6d6d6` | `#bcbcbc` | `#a2a2a2` | `#898989` | `#717171` | `#595959` | `#434343` | `#2e2e2e` |
| `data-seq-gray-*` | dark | `#2e2e2e` | `#434343` | `#595959` | `#717171` | `#898989` | `#a2a2a2` | `#bcbcbc` | `#d6d6d6` | `#f2f2f2` |

#### Type scale

| Style | Font | Size / line | Weight | Tracking | Case | Class, Tailwind |
| --- | --- | --- | --- | --- | --- | --- |
| `hero` | Inter | 56px / 60px | 800 | -0.015em | none | `.hero`, `text-hero` |
| `h1` | Inter | 40px / 44px | 700 | -0.01em | none | `.h1`, `text-h1` |
| `h2` | Inter | 28px / 34px | 700 | -0.005em | none | `.h2`, `text-h2` |
| `h3` | Inter | 20px / 28px | 600 | normal | none | `.h3`, `text-h3` |
| `body` | Inter | 17px / 28px | 400 | normal | none | `.body`, `text-body` |
| `small` | Inter | 14px / 22px | 400 | normal | none | `.small`, `text-small` |
| `nav` | Geist | 13px / 20px | 600 | 0.005em | none | `.nav`, `text-nav` |
| `table-header` | Geist | 13px / 18px | 600 | 0.005em | none | `.table-header`, `text-table-header` |
| `label` | JetBrains Mono | 12px / 16px | 500 | 0.08em | uppercase | `.label`, `text-label` |
| `code` | JetBrains Mono | 14px / 22px | 400 | normal | none | `.code`, `text-code` |
| `wordmark` | Inter | 56px / 56px | 800 | -0.02em | none | none |

#### Fonts

| Family | Stack |
| --- | --- |
| `--font-sans` | Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif |
| `--font-ui` | Geist, Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif |
| `--font-mono` | "JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace |

#### Spacing

| Token | Value | Tailwind |
| --- | --- | --- |
| `space-1` | `4px` | `p-1` and the other spacing utilities |
| `space-2` | `8px` | `p-2` and the other spacing utilities |
| `space-3` | `12px` | `p-3` and the other spacing utilities |
| `space-4` | `16px` | `p-4` and the other spacing utilities |
| `space-6` | `24px` | `p-6` and the other spacing utilities |
| `space-8` | `32px` | `p-8` and the other spacing utilities |
| `space-12` | `48px` | `p-12` and the other spacing utilities |
| `space-16` | `64px` | `p-16` and the other spacing utilities |
| `space-24` | `96px` | `p-24` and the other spacing utilities |

#### Radius

| Token | Value | Use |
| --- | --- | --- |
| `radius-0` | `0px` | Cards, panels, tiles, avatars |
| `radius-sm` | `2px` | Inline code, switches |
| `radius-md` | `4px` | Buttons and inputs. A badge is a pill and takes no radius token |

#### Stroke

| Token | Value | Use |
| --- | --- | --- |
| `stroke-hair` | `1px` | Dividers, card and control edges |
| `stroke-bold` | `2px` | The focus ring, the current-page underline |

#### Layout

| Token | Value | Tailwind |
| --- | --- | --- |
| `measure` | `68ch` | `max-w-measure` |
| `page-max` | `1120px` | `max-w-page` |
| `reading-row` | `51px` | `max-w-reading-row` |
| `reading-compact` | `39px` | `max-w-reading-compact` |

<!-- tokens:end -->

### Surfaces

The light theme is inverted from the first design system Before, the page was white, cards a 4 percent grey and raised parts a 9 percent grey: the cleanest surface was the empty page and content sat on grey over grey. Now the page is a soft ground and content sits on white, the highest-contrast surface, with a firmer edge. Dark already worked this way round and is unchanged.

| Layer                                       | Token            | Light     | Dark      |
| ------------------------------------------- | ---------------- | --------- | --------- |
| Page ground                                 | `bg`             | `#ececea` | `#000000` |
| Card, panel, table: where content is        | `surface`        | `#ffffff` | `#111111` |
| Inset: table header, input, the dock's frame, a hovered or selected row | `surface-raised` | `#f6f6f4` | `#1e1e1e` |
| Header, footer and rail rows                | `chrome`         | `#f6f6f4` | `#000000` |
| Edge                                        | `line`           | `#cfcfcb` | `#2e2e2e` |

- Content goes on `surface`. Never put a card on a card; one step of inset is the limit.
- A card stands off the page by its brightness as well as its `line` edge: 1.18 to 1 in light, 1.11 to 1 in dark.
- Ink on a card is 19.8 to 1 in light. `ink-muted` is at least 5.9 to 1 on every surface in both modes; `token-contrast.test.ts` prints the full table.

### Motion and focus

These two are fixed values in the package's `secretcity-overrides.css`, not tokens.

| Property       | Value                                                               | Notes                                                       |
| -------------- | ------------------------------------------------------------------- | ----------------------------------------------------------- |
| Duration       | 120ms                                                               | Colour, background, border, opacity, fill and stroke only   |
| Layout motion  | None                                                                | Nothing slides, grows or springs                            |
| Reduced motion | No transitions or animations under `prefers-reduced-motion: reduce` |                                                             |
| Focus ring     | `stroke-bold` solid `red-text`, offset `space-1`                    | On every interactive element; keep `outline` off components |
| Selection      | `red` ground, `on-red` text                                         | Text selection only                                         |

## The frame

Every app is the same three columns and the same three rows. The header row and the footer row are both 64px and run unbroken across the left rail, the content and the right dock, so every edge lines up. The dock is the assistant panel ([docs/assistant.md](assistant.md)), the left rail's mirror: a narrow rail when closed, twice the open rail's width when open, and inside it one frame that shows the assistant's own site. An admin, or the app's code, can turn it off; then the column is not drawn. A header-only frame with the primary navigation in the top bar is not part of the design system.

```
+------+---------------------------------------------+------------------------+
| [f.] |  Page title               [actions] [user]  | Assistant (finance) [>] |  64px
+------+---------------------------------------------+------------------------+
|  []  |  Overview  Jobs  Users      <- subnav       |                        |
|  []  |                                             |   one frame from the   |
|  []  |  content, held to page-max, scrolls here    | assistant's own origin |
|  []  |                                             |                        |
+------+---------------------------------------------+------------------------+
| [<]  |  Finance · secretcity.dev    one line [...] |  footer row            |  64px
+------+---------------------------------------------+------------------------+
  57px   the content gives up the width                 520px open, 57px closed
  (260px open)
```

| Part           | Dimension and rule                                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Grid           | Three columns (left rail, content, right dock) and three rows (64px header, the body, 64px footer), filling the viewport. The body row scrolls inside the content column; the header and footer rows never move |
| Header row     | 64px, `chrome`, a `stroke-hair` `line` underline, across all three columns. In the content column: at the left the title of the page on screen in `nav` and `ink`, as the page's one `h1` (`pageTitle`); at the far right the current-user menu, with any view controls just before it. Side padding `space-4` under 640px, `space-8` above |
| Footer row     | 64px, `chrome`, a `stroke-hair` `line` overline, across all three columns, always present. In the content column it is one line that never wraps: the app lockup at the left (`<app name> · <family>`, from `brand`), the app's own items at the right (`footerItems`). Items that do not fit fold into a menu at the right end. No page hides it |
| Left rail      | Kumo `Sidebar`, `collapsible="icon"`, `peekable`, on `chrome` with a `line` edge. 57px as icons, 260px (16.25rem) open. Its header row holds the app tile and name and links to `/`; its footer row holds the collapse trigger. It remembers whether the person left it open, per app |
| Primary nav    | In the left rail: groups, each a label in `nav` style (`ink-muted`) over links, each link a Phosphor `regular` icon and a label. Inactive `ink-muted`; current `ink` with a `stroke-bold` marker in the theme red on its left edge, no fill. Admin links are their own group, labelled Administration, shown only to admins |
| Right dock     | The assistant panel: Kumo `Sidebar` on the right, `collapsible="icon"`. 57px closed, 520px open (twice the open rail). Header row: the title ("Assistant"), which app it is talking about, and the connection as a pill. Body: one frame from the assistant's own origin. Footer row: who is signed in, and a link that opens the assistant in a new tab. Closed, it is a rail with one icon and a count of what waits on the person. It rests closed and remembers, per app |
| The dock's frame | One `iframe` whose source is the root of the one configured origin (`service.yaml` `frame.assistant.origin`, baseline `BL-304`: https, one origin, not a local host). With no origin configured the body shows a plain "Not connected" state and no frame is rendered. With one, the frame is drawn out of sight while the panel says "Loading the assistant", and is shown when the assistant posts that it is ready. When no answer comes in 8 seconds the panel shows "Sign in to the assistant" with a link that opens it in its own tab and a "Try again" button: signing in cannot complete inside a frame. The frame is sandboxed (scripts, its own origin, forms, popups): it cannot navigate the app's window. The assistant is never bundled into an app |
| What the page tells the assistant | One small message when the panel opens and when the person moves: the app id, the route and the selected entry id. Sent by `postMessage` to that exact origin; the frame listens only to that origin. Nothing else crosses |
| Notice band    | Optional, directly under the header row in the content column: a thin `surface` band with a `line` underline and one `small` `ink-muted` line (`NoticeBand` in `AppFrame`'s `notice`). A critical notice takes the red wash and is read out as an alert |
| Section subnav | Horizontal, in the page, directly under the header row and above the content: Kumo `Tabs`, `underline` variant, link-based, current item `aria-current="page"`. This is the only secondary navigation; the rail never nests a second level |
| Page column    | Max `page-max` (1120px, `max-w-page`), centred in the content column, `space-4` side padding under 640px and `space-8` above |
| Content        | `space-8` top and bottom padding, on `bg`. The content column is a container (`@container`): an open dock takes 520px from it, so a page lays itself out against the column's width (`@4xl:grid-cols-4`), not the viewport's. A page has no heading of its own for its title (the header row holds it); it starts with a `body` sentence in `ink-muted` held to `measure` (68ch), or with its content. Sections inside a page use `h2`; they are `space-8` to `space-10` apart |
| Under 1,280px  | The dock opens over the content instead of pushing it; closed, its rail stays in the grid. While it is open over the content it is a sheet: a scrim covers the rest, focus moves into the dock and stays there, and Escape or a click on the scrim closes it and returns focus to its toggle |
| Under 768px    | Both rails leave the grid (Kumo's `md`). The header row gains a button at each end: the left slides the navigation in over the page, the right opens the dock at the full width. Escape or a tap on the scrim closes either. Nothing scrolls sideways |
| Skip link      | First focusable element; visible on focus; jumps to `#main` |

`AppFrame` from `@secretcity/ui` draws all of this; apps pass the frame settings (app id, the asset register address, assistant origin), the brand, the primary navigation as groups, the page title, the current path (`currentPath`), the user menu and the content. The optional props are `headerActions`, `assistantEnabled`, `assistantTitle`, `subnav`, `notice` and `signedInAs`. Primary navigation is `primaryNav: PrimaryNavGroup[]`, each group `{ label?, items: { href, label, icon, activePrefix?, adminOnly? }[] }`; a flat list of items is one unlabelled group. Pass `isAdmin` so `adminOnly` items show for admins. Put an app's pages in the rail and their siblings in a section subnav; do not put primary links in the header row, do not add a second sidebar and do not draw an assistant panel of the app's own.

Before an assistant is deployed the panel ships closed and empty of a frame. The row and column structure lands first, so the day an assistant is live it is one setting. The frame inside the panel rests on the person's sign-in carrying into a frame from the assistant's hostname, and on the assistant allowing itself to be framed by the apps.

## Components

Use Kumo first, themed by [`kumo.md`](kumo.md). `@secretcity/ui` adds the frame, the badges, the standard forms and the profile pieces below. Every component is props-driven: none fetches.

### Frame and profile (`@secretcity/ui`)

| Component                                              | Use for                                                                                            | Rules                                                                                                        |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `AppFrame`                                             | The frame of every page (baseline `BL-403`)                                                        | One per app; the app sets `data-theme="secretcity"` and `data-mode` on the root. Pass `settings`, `currentPath`, `renderLink` (also on `SectionSubnav`) so the router handles clicks, `primaryNav` as labelled groups of icon links, and `isAdmin` |
| `ApplicationLogo`, `ApplicationBrand`                  | The tile, and the tile with app and family names                                                   | The tile never sits beside a wordmark                                                                        |
| `SectionSubnav`                                        | Sibling pages of one section                                                                       | Under six words per label; current page marked                                                               |
| `CurrentUserMenu`                                      | The signed-in person: avatar, preferred name, an optional link to their profile, colour mode, Sign out | Disabled while the person loads                                                                              |
| `Avatar`                                               | A person, at 24, 32, 48 or 96px                                                                    | Square, `radius-0`; the person's initials on `surface-raised`                                                |
| `ProfileSection`, `ProfileFieldRow`, `ProfileLinkList` | A profile page layout                                                                      | Section = `h3` title + one-line description; rows are label left, value right                                |
| `EmptyState`                                           | A list or page with nothing yet                                                                    | Title says what is missing, description says what to do, one action                                          |
| `Callout`                                              | A note, tip, warning or critical message inline                                                    | Told apart by a `label` word and an icon in `ink`; only `critical` takes `red-wash` and `red-text`           |
| `BrandButton`                                          | A Kumo `Button` defaulting to `primary`                                                            | One per view                                                                                                 |
| `HealthBadge`, `SeverityBadge`, `GoodScaleBadge`, `LifecycleBadge`, `VersionBadge`, `CountBadge`, `KindBadge`, `InfoBadge`, `ChangeBadge`, `AbsentBadge`, `NeedsYouBadge` | Every badge ([Badges](#badges))                            | Kumo's `Badge` with the colours fixed; apps never choose a badge colour by hand                              |
| `AssetRef`, `Value`, `Duration`, `Time`                | A named thing, a number and a time ([Standard forms](#standard-forms))                             | No app formats a name, a number or a time by hand                                                            |
| `AssetIcon`                                            | The icon of a vendor or product, from the registry ([Iconography](#iconography))                   | A Phosphor glyph by key or kind; an app's own mark is never recoloured                                                     |

### Kumo components

| Need                | Component                     | Variants and states                                                                                    | Notes                                                                                               |
| ------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Action              | `Button`                      | `primary` (inverse: black in light, white in dark; one per view), `secondary` (default), `outline`, `ghost` (toolbars); disabled, loading | Label is a verb in sentence case: "Save changes". Icon-only buttons have `aria-label` and a tooltip |
| Badge               | `Badge`, through the wrappers | See [Badges](#badges)                                                                                  | A pill. Always the typed wrapper for the use; a bare `Badge` in grey, outline or ink is not emphasis |
| Text field          | `Input`, `Field`, `Select`    | Default, focus, error (message under the field), disabled, read-only                                   | Label above, always visible; help text in `small` `ink-muted`; `surface-raised` fill, edge is `line-strong` |
| Choice              | `Checkbox`, `Radio`, `Switch` | Checked, unchecked, disabled                                                                           | A switch applies at once; a checkbox waits for Save                                                 |
| Tabs within a page  | `Tabs`                        | `underline`                                                                                            | Sub-sections of one page use underline tabs, never a segmented control. Segmented is for small value toggles only (colour mode, a time range). Navigation between routes uses `SectionSubnav`, not a Tabs panel |
| Table               | Kumo `Table`; `AssetTable` for asset rows (it uses `.data-table`) | Header row on `surface-raised`; row hover `surface-raised`; sortable header has an arrow icon          | `table-header` style on `th`; values right-aligned; no zebra stripes. Sits on a `surface` card      |
| Dialog              | `Dialog`, `LayerDialog`       | Title, body, actions right-aligned: `ghost` Cancel then the action                                     | For a decision or short form only. Destructive confirmation names what is deleted                   |
| Menu                | `DropdownMenu`                | Items, radio items, link items, separators                                                             | `nav` style; max one level                                                                          |
| Message to the page | `Callout`, Kumo `Banner`      | See `Callout`                                                                                          | Toasts are for confirmation of an action, never for errors the person must act on                   |
| Empty list          | `EmptyState`                  | One action                                                                                             | Never a blank table                                                                                 |
| Grid and empty      | `Grid`, `GridItem`, `Empty`, `Flow`, `Breadcrumbs`, `Tooltip`, `LinkButton` | Used by the reference site and `AppFrame` | Layout and helpers; see [`kumo.md`](kumo.md#per-component-rules) |
| Progress            | `Meter`, `Loader`             | Square bar in `data-1`                                                                                 | Skeleton text in `ink-muted` "Loading…" beats a spinner for pages                                   |
| Chart               | Kumo chart, `palette`         | See Data displays                                                                                      |                                                                                                     |

### Forms

- One column, fields `space-4` apart, a `ProfileSection` per group. Labels above fields, never placeholders as labels.
- Validate on submit and on blur; show the message under the field in `data-critical-text` (the critical status colour) with an icon; focus the first invalid field. A field error is a state, not "needs you", so it never takes the theme red.
- The primary action sits at the end of the form; Cancel is `ghost` before it.
- Autosave controls (switches, colour mode) save on change and confirm in words ("Saved").

### Tables

Kumo's `Table` (or `AssetTable`, which carries the `.data-table` class) on a `surface` card, with `th` in the `table-header` style on `surface-raised`, `space-3` cell padding, `stroke-hair` `line` row dividers. Rows follow the [row order](#standard-forms). An identifier is plain `code` text; a number is a `Value`; a time is a `Time`. A table over about 20 rows paginates (Kumo `Pagination`). The empty table is an `EmptyState`.

## Standard forms

The thing a row is about is the most prominent text in it and is always a link to that thing's page in the asset register. Numbers and times each have one form, used everywhere. These are components in `@secretcity/ui`, so no app formats a name, a number or a time by hand.

| Piece           | Component  | Form                                                                                                                                                                                                                             | Why                                                                                         |
| --------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Asset reference | `AssetRef` | Its vendor or product icon at 16px, then its name in bold `ink`, underlined as a link to its asset register entry; its kind after it in `ink-muted` where the row does not already say. On hover, a card from the asset register (the `hoverCard` slot) | A plain bold name means leaving the page and searching to find out what it is              |
| Measured value  | `Value`    | The number in semibold with tabular figures, then the unit, smaller and in `ink-muted`, after a thin space: 41 ms, 18.4k, 2.5 Gb/s. Right-aligned in tables. No box, no colour                                                    | A value in muted grey is the faintest thing in the row                                      |
| Time            | `Time`     | Within a day, how long ago ("3 min ago", "2 min · since 14:16"); the clock time alone for today; day and month added for other days; always Melbourne time (`Australia/Melbourne`). The exact time is on hover                    | One screen must not mix "since 14:16", UTC stamps and relative times                        |
| Duration        | `Duration` | A duration is a value: 88 s, 4 min                                                                                                                                                                                               | The same form as any other measured number                                                  |
| Row order and alignment | `AssetTable` | Health, the asset, severity if there is an incident, then values and time on the right. Every column lines up down the table: the health column has one fixed width with the badge centred in it, so every asset mark and name starts at the same point whatever the badge says | One order to learn, on every board, and nothing that jogs left and right between rows |

- **Asset reference.** `AssetRef` takes the entry id and reads the asset register address from the frame settings (`service.yaml` `frame.atlasUrl`); the link is `<atlasUrl>/entries/<id>`. Until an entry exists, or with no asset register address configured, the name renders the same way without the link. The mark comes from the icon registry by `vendor`, falling back to the Phosphor glyph for its `kind`.
- **Value.** Thousands are grouped with a comma (18,400). At most one decimal place unless `decimals` fixes it; a trailing zero is dropped. `compact` shortens from 1,000 up: 18.4k, 2.5M. A negative number takes a true minus sign. A missing reading is an en dash. The percent sign follows the number with no space; every other unit follows a thin space.
- **Time.** `form="ago"` (the default) is how long ago for anything under 24 hours old ("just now" under a minute, then whole minutes, then whole hours), then the date form. `form="clock"` is the clock time alone for today (14:16), day and month for another day (12 Nov, 14:16), and the year too outside this year. `form="since"` is the elapsed time and the clock time of an open state ("2 min · since 14:16"). The 24-hour clock, always.
- **Time zone.** Every time is shown in one fixed zone, `Australia/Melbourne`, whatever zone the reader's browser or the Worker runs in, so one screen never mixes zones. The kit ships it because its maintainer lives there; it is a design rule you can change for your own app. Change `TIME_ZONE` in `packages/ui/src/format-time.ts` to an IANA zone name such as `Europe/London` (`MelbourneParts` and the `Time` component's doc comment in `packages/ui/src/time.tsx` still say Melbourne, so update those words too), then update the Melbourne expectations in `packages/ui/src/format-time.test.ts`, which fail until you do. Keep one zone for the whole app; never let each reader's browser choose.
- **Duration.** Seconds under two minutes, minutes under two hours, hours under two days, then days; rounded down. A duration that is missing or not a number is an en dash, never "0 s".

### Row order and alignment

A table or list of asset rows is one grid with fixed columns, never a flex row laid out by hand. `AssetTable` is the one primitive for it: an app passes rows as data and the table draws every cell.

| Column   | Width and alignment                                                                                   | Holds                                                         |
| -------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| Health   | One fixed width, 96px plus the cell padding: wide enough for the widest badge, "Degraded". Centred    | A `HealthBadge`                                               |
| Asset    | Takes the width that is left. Starts at the same point on every row, whatever the badge beside it says | An `AssetRef`, then a `SeverityBadge` directly after the name when there is an incident |
| Values   | One column each, as wide as its widest value, right-aligned, tabular figures                           | A `Value` or a `Duration`                                     |
| Time     | The last column, right-aligned, tabular figures                                                        | A `Time`                                                      |

- The widths live in `secretcity-components.css` (`.asset-table`). `asset-table.layout.test.tsx` draws the table in a browser in light and dark and fails if the asset references do not share a left edge, a badge is off centre, the widest badge does not fit, or the values and times do not end on one right edge.
- Under a narrow width the table scrolls sideways inside its card; the columns never collapse into a stack.
- A short list in a card hides the column headings (`hideHeader`); they stay for assistive technology.

## Data displays

Charts, maps and dense dashboards need more hues than the interface allows, so their marks take the `data-*` palette (tables above). Chrome stays in interface tokens: text, grid lines, axes and surfaces use `ink`, `ink-muted`, `line` and `surface`. The theme red is never on data.

| Palette     | Tokens                                    | Use                                                                                                                                                                                    |
| ----------- | ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Single      | `data-1`                                  | One series, a meter, a spark line, a tile's trend: always the first data colour, blue, in every app                                                                                    |
| Categorical | `data-1`, `data-2`, `data-5`, `data-13` beside health; `data-1` to `data-16` otherwise | Which series. On a surface that also shows health, take the order beside health (`SERIES_BESIDE_HEALTH`): slots 3, 4, 6 and 8 read as green, yellow and red. Assign in a fixed order and let the colour follow the entity, not its rank. Past four, use small multiples or fold the tail into `data-other` |
| Sequential  | `data-seq-<hue>-100` to `900`             | Magnitude, one hue per ramp. Blue by default                                                                                                                                           |
| Diverging   | `data-div-cool-5` to `data-div-warm-5`    | Above and below a baseline, with a grey midpoint                                                                                                                                       |
| Status      | `data-good` ... `data-critical`, `*-text` | Health, severity and a series that means good or bad. Always with a sign, icon or word. One set, in every app                                                                          |
| Other       | `data-other`                              | The Other bucket, muted and no-data series                                                                                                                                             |

- Lines 2px, markers at least 8px, a 2px `surface` gap between adjacent fills.
- Value labels, legends and axis text stay in `ink` or `ink-muted`, never in the series colour.
- A chart with two or more series has a legend and a table view, and never a second y-axis.
- In code, `seriesColour(index)` and `SINGLE_SERIES_COLOUR` (`chart-series.ts`) give the CSS colour of a series for SVG and HTML charts; `NEVER_A_SERIES` lists the tokens that may never be one. `palette` from `@secretcity/ui` resolves every token per mode for canvas charts, and `slotFor` gives each entity a stable slot. In CSS and SVG, use the Tailwind utilities (`fill-data-3`, `text-data-good-text`).
- Product-specific data colours are an extension file in the app that only references these tokens (`BL-406`). An app has no accent of its own.

## Pattern surfaces

The kit's reference site, https://kit.secretcity.dev (a static site in the kit repository, not part of an app made from it), holds the patterns, built from `@secretcity/ui` with neutral sample data (Service A to M, regions by compass point, requests and latency). They are not a product: start from the nearest recipe in [`ui-patterns.md`](ui-patterns.md) and replace the sample. Every page works under both theme presets and in system, light and dark.

| Page | Frame | Pattern | Components |
| --- | --- | --- | --- |
| `/` | Site | Landing: hero globe with floating figures, principles, pattern families, where to start | `SiteFrame`, `DottedGlobe`, `PlaceMap`, `StatTile`, `Sparkline`, `StatusStrip`, `CodeBlock` |
| `/guides`, `/guides/data-display`, `/guides/data-display/choosing-a-chart` | Site | Section, sub-page and sub-sub-page: side navigation, breadcrumbs, on-this-page, prose, callouts, tables, code, figures, previous and next | `DocsLayout`, `Breadcrumbs`, `Pager`, `PostureBanner`, `CodeBlock`, `ImagePlaceholder` |
| `/colour` | Site | Theme colours against the information palette, the scales, where each colour goes, do and don't | Swatches from the tokens |
| `/patterns` | App | Overview dashboard: needs-you strip, posture banner, six figures (one waiting for its first reading), hero place map, status lines, priority strip, stacked bars, donut, ranked bars | `NeedsYouStrip`, `PostureBanner`, `StatTile`, `PlaceMap`, `StatusLines`, `PriorityStrip`, `BarChart`, `DonutChart`, `RankedBars` |
| `/patterns/charts` | App | Line with target, several series, area, stacked area, bars, ranked bars, stacked bars, small multiples, donut, meters, split bars, popover anatomy | `LineChart`, `BarChart`, `RankedBars`, `DonutChart`, `UsageMeter`, `SplitBar` |
| `/patterns/status` | App | Status lines with 90-day strips, hourly state grid, activity in the blue ramp, timeline, lifecycle stepper | `StatusLines`, `HeatGrid`, `RampLegend`, `Timeline`, `Stepper` |
| `/patterns/services` | App | Dense sortable table with a filter, a centred state column, inline sparklines, outcome split bars, version and change badges; a region latency grid | `Sparkline`, `SplitBar`, `VersionBadge`, `ChangeBadge`, `EmptyState` |
| `/patterns/flows` | App | Place map with a source node and flows to a hub, pipeline hero, dotted globe, stage table | `PlaceMap`, `PipelineFlow`, `DottedGlobe` |
| `/patterns/services/service-a` | App | Detail view: header with state, version and change, figures, latency with target, rollout, 90 days, history, facts | `Breadcrumbs`, `StatTile`, `LineChart`, `Stepper`, `UsageMeter` (progress), `StatusStrip`, `Timeline` |
| `/components` | App | Every badge kind, the standard forms, a form with validation in the critical colour, and the asset table | The badges, `AssetRef`, `Value`, `Duration`, `Time`, Kumo `Input` with `error`, `AssetTable` |

- **Two frames.** `SiteFrame` and `DocsLayout` carry pages read top to bottom; `AppFrame` carries anything a person checks, compares or acts on. A route chooses with `staticData.page.frame` (`"site"`, or the default `"app"`); the reference site's root layout switches between them, and the app's own root layout draws `AppFrame` only. Never both on one page.
- **Detail on hover.** Every mark, cell and region carries `dataTip(title, ...points)`; one `DataTipLayer` per frame draws it on hover and keyboard focus, and Escape closes it. A popover never holds the only copy of a figure.
- **Theme colours against the information palette.** Chrome is black and white with one red for "needs you". On data: health is green, yellow, red; information is blue (`info`, `data-1`); change is violet; absence is an outline in `line-strong` or `data-other`; intensity is the sequential blue ramp. The styles are in `packages/ui/src/secretcity-viz.css`, every colour a `var()` of a token.
- **Planned is still real.** A figure waiting for data is drawn whole and muted with one line on what it waits for (`StatTile` `inactive`).
- The Kumo showcase stays under Reference (`/kumo`) as the component reference; `/shell` shows the frame's pieces.

### Hero visuals

The kit's hero visuals are ported from the secretcity ops app and keep its geometry, timing and motion rules. Each is coloured only through tokens and draws neutral sample data on the pattern pages.

| Component | What it shows | Ported from |
| --- | --- | --- |
| `FlowField`, `FlowLink`, `FlowPath` | A connector: a hairline rail at a third strength, comets that ease along it (volume is comet count, 0 to 6; activity is pace), a ring that pings on arrival, coloured by `state` (`neutral`, `info`, `change`, `good`, `warn`, `serious`, `crit`). `held` draws an inactive rail dotted with nothing moving. | `packages/ops-ui/src/kit/flow-link`, `network-map/flow-path.tsx` |
| `PlaceMap` | The dotted world with its coast, a source node at the left where flows start, a mark per place by its kind, flows to each place and on to a hub, codes placed clear of neighbours. | `command-centre/network-map` (`sky.tsx`, `places.ts`, `world-dots.ts`) |
| `DottedGlobe` | An orthographic globe of land dots with bubbles sized by area, place marks by kind, a card per place on hover and focus, and a ranked list if the land fails to load. It turns 10 degrees each way over 40 seconds. | `blog/blocks-globe` |
| `PipelineFlow` | Sources into an intake ring by share, the set-aside arc and drop, a store and a serving station, fanned out to consumers. One drawing from 1000px of its own width; stacked with short beams below that. | `records/flow` |

- **Motion stops.** Every flow pauses while off screen and stops under `prefers-reduced-motion`, keeping a still comet near its arrival end so its state still reads; `motion="reduced"` forces the still picture. The globe stops turning under the pointer, on focus, off screen, in a hidden tab and under reduced motion.
- **Colour by meaning.** Flow is information, so it moves in `info`; a flow into a place that needs a look takes the place's state. A theme restyles a flow state through `--sc-flow-colour` on `.sc-flow[data-state="…"]`.
- **Theme options.** Four props let a theme draw richer flows without forking a component; each default leaves the picture as it was, and colours still come only from tokens or CSS variables.
  - `DottedGlobe` `flows`: a list of `GlobeFlow`s (`from` and `to` as a place `id` or a `{ lat, lon }`, with `state` (default `info`), `pulses`, `pace`, `held`, `direction`, `className` and `arrival`). Each is a great-circle arc lifted off the sphere, drawn over the bubbles and under the place marks, turning with the globe and left out where it passes behind it (`globeArcPath`). The flows pause off screen and keep still under reduced motion, as a `FlowField`'s do.
  - `GlobePlace` `bubbleColour`: a token name (`"data-2"`) or a CSS custom property (`"--my-theme-ramp-3"` or `"var(--my-theme-ramp-3)"`); anything else, a hex included, is ignored (`themeColourValue`). A bubble that needs a look keeps its health colour.
  - `labelSide` on a `GlobePlace`, a `MapPlace` and a `MapHub`: `left`, `right` or `auto` (default). On the globe `auto` writes the label to the right, and to the left towards the globe's right edge; on the map a named side is kept and the other codes place around it.
  - `FlowLink` and `FlowPath` `className`: more classes on the flow's group beside `sc-flow`. `FlowLink` `direction="return"` runs the comets back from `to` to `from` with the arrival ring at `from`; both write `data-direction="return"`, so a theme that colours a comet along its journey can run that colour back (`.sc-flow[data-direction="return"]`).
- `WorldMap` and `StationChain` remain for apps that use them; `WorldMap` now draws a `PlaceMap` without a source, and the chain's beams are `FlowLink`s.

### Brand marks

A theme package puts its own marks into the frame and the hero visuals through one provider, without forking a component. Put it at the app's root, round the router in `apps/web/src/main.tsx`:

```tsx
import { BrandMarksProvider, type BrandMarks } from "@secretcity/ui";

const marks: BrandMarks = {
  // Drawn in place of ApplicationBrand in the app frame's sidebar and the site frame's top bar.
  lockup: <MyThemeLockup />,
  // SVG at (0, 0) in the drawing's units, about 8 across; `state` is the place's health.
  placeMarks: {
    origin: ({ size }) => <rect x={-size} y={-size} width={size * 2} height={size * 2} />,
    edge: ({ size, state }) => <circle r={size} data-state={state} />,
  },
};

<BrandMarksProvider marks={marks}>
  <RouterProvider router={router} />
</BrandMarksProvider>;
```

- **Fallbacks.** With no provider, or for anything a theme leaves out, the kit draws its own: the tile lockup, a diamond for kind `origin` and a ringed dot for `edge` and every other kind (`NEUTRAL_PLACE_MARKS`, `DiamondMark`, `RingedDotMark`).
- **Kinds are the data's.** `PlaceMap` places default to `edge` and its hub to `origin`; a `DottedGlobe` place is drawn as a mark when it has a `kind`. A theme may name further kinds.
- **What stays the kit's.** The provider changes marks only. Colours still come from tokens, and a theme draws its marks in tokens too. The kit ships no theme's lockup, logo or marks.

## Name, tile and lockup

- Each app has a tile: one lowercase letter in Inter ExtraBold and a red full stop, on a square black tile (light surfaces) or white tile (dark surfaces). `vp run brand:generate` draws it from `service.yaml`, with every favicon and app icon. One letter per app; no two apps share one.
- In the app chrome the tile sits in the 32px logo slot, the app name beside it in `nav` and `ink`, and the family name (`brand.family`, for example `secretcity.dev`) below in `nav` and `ink-muted`. `ApplicationBrand` renders this lockup.
- The tile stands alone. It never sits beside a wordmark, and nobody recolours, rounds, frames or shadows it.
- The `wordmark` type style (Inter ExtraBold 56/56, tight tracking) is for the family name on the design system's own pages, not app chrome.
- Write the family name `secretcity.dev`: lowercase, one word, with the dot, even at the start of a sentence.

## Iconography

Two sources, one rule each.

| Source                           | Used for                                                                                                                                                         | How                                                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Phosphor (`@phosphor-icons/react`) | The interface itself: navigation, actions, kinds of thing in general (a server, a network, a key), and any asset with no mark of its own                       | `regular` weight only (`BL-404`), in `ink` or `ink-muted`, at 16, 20 or 24px, with a text label unless the meaning is already on screen           |
| Product icons an app holds the right to use | A product named in the app's own data, where the app has permission to show its logo | The product's own icon in its own colours, never recoloured, registered in `cloudflare-product-icons.ts`. The kit ships none: logos belong to their owners (Cloudflare's guidelines require its written permission), so each product resolves to a Phosphor glyph in ink |

- **One registry.** A single table in `@secretcity/ui` (`icon-registry.ts`) maps a vendor or product key to its icon. The asset register records the vendor and product of each entry, so `AssetRef` picks the icon by itself. Nothing chooses an icon by hand.
- **A mark is identity, never state.** It is not tinted green or red and is not greyed to mean "down". Health is the badge beside it.
- **A missing mark falls back** to the Phosphor glyph for that kind of thing, in ink, so a gap looks deliberate and is easy to spot and fill.
- **Sizes:** 16px in rows and references, 20px in cards and the rail, 24px on maps. Never larger than the text block it labels.
- **Where a mark is wrong:** not in navigation (Phosphor only), not as a button, not in a chart.
- **Format:** SVG, a square view box, with a light and a dark variant where the mark needs one.
- Pair an icon with a text label unless its meaning is already on screen. An icon-only button has an accessible name and a tooltip. Decorative icons carry `aria-hidden`. Icons never take the theme red.
- Prefer the plain glyph (`Info`, `Warning`, `ArrowSquareOut`) over decorative ones; an external link gets `ArrowSquareOut`.

## Voice

- Sentence case everywhere: titles, buttons, menu items, table headers, badges. The only capitals are the `label` style, which sets itself.
- No emoji, no exclamation marks, no hype words ("seamless", "powerful").
- Say what happened and what to do about it. An error names the problem and the fix: "The logo must be a path on this site, such as /brand/logo.svg."
- Buttons are verbs ("Save changes", "Add link"); empty states say what is missing and the next step; confirmations are past tense and short ("Saved").
- Address the person as "you"; refer to the app by its name; write `secretcity.dev` as a lowercase domain.

## Accessibility

The contrast thresholds are the ones `tools/ui-audit` checks in the monorepo, and the token pairs below meet them in both modes. `token-contrast.test.ts` computes every pair and fails under the minimum.

| Element                                               | Minimum                                                                      | Where it comes from                                                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Text under 24px, or under 18.66px bold                | 4.5 : 1 against its ground                                                   | WCAG 1.4.3; `ink` and `ink-muted` on `bg`, `surface`, `surface-raised` and `chrome`; `red-text` on the same and on `red-wash`; every badge's text on its fill |
| Large text (24px, or 18.66px at weight 700 and above) | 3 : 1                                                                        |                                                                                                           |
| Form field edges                                      | 3 : 1 against the adjacent colour                                            | WCAG 1.4.11; `line-strong` is 3 : 1 or better on every surface in both modes                              |
| Icons and graphics that carry meaning                 | 3 : 1                                                                        | `ink`; never `line`, which is decorative                                                                  |
| Chart marks                                           | Distinguishable from the ground (1.5 : 1 or more), and never by colour alone | Legend, labels and a table view; surface-coloured strokes are gaps                                        |

- Keyboard: every control reachable in reading order with the focus ring visible; no keyboard traps; menus and dialogs close with Escape and return focus.
- Targets: at least 24px square; Kumo `sm` buttons meet this, avatars in menus are decorative.
- Landmarks: one `header`, the left rail named "Primary" (an `aside`, a `nav` while it slides over a narrow screen), the dock named for the chat, section subnav named for its section, one `main` with `id="main"`, one `footer`. The skip link is first.
- Names: icon-only buttons have `aria-label`; avatars beside a name are `aria-hidden`; the tile has `role="img"` and "<name> logo"; a vendor mark beside its name is `aria-hidden`.
- Status never by colour alone: a health badge always has its word, a severity badge its P number. Motion respects `prefers-reduced-motion`.
- Run `tools/ui-audit` (monorepo) against any new page in both modes before handing it back.

## Decisions

The decisions behind this standard, as made on 13 Nov 2026 unless dated otherwise.

| #   | Decision                                 | What was chosen                                                                                                                                              |
| --- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Badges                                   | Yes. Rounded pills in the heading font; hard square number icons with code text are an anti-pattern                                                               |
| 2   | The ops palette                          | No ops accent (garnet is retired): the standard data colours, blue for a single series, with health and status words consolidated into badges                     |
| 3   | Severity colour                          | A strict green, yellow, red pattern for health; severity starts at the danger red; an all-good scale starts at green                                              |
| 4   | "Needs you"                              | Keeps the theme red, as a badge only                                                                                                                              |
| 5   | The light theme                          | Inverted: a soft ground with content on white                                                                                                                     |
| 6   | The frame and the dock's sizes           | Yes: uniform 64px header and footer rows; the dock 57px closed and 520px open, serving the Cloudflare OS origin as a frame                                        |
| 7   | The dock's resting state                 | Closed, and it remembers                                                                                                                                          |
| 8   | The dark theme's ground                  | Kept at `#000000`                                                                                                                                                 |
| 9   | Standard forms and icons                 | Standard forms for an asset (prominent, linked to the asset register), a measured value and a time; the icon standard across Phosphor and product icons |
| 10  | A greyscale palette                      | Ruled out. Decided: a palette built only from steps of grey between dark and light is not viable for status or data. He stated it as already ruled out earlier; no earlier written record exists |
| 11  | Grey is never emphasis                   | Amended at 17:45 on 13 Nov 2026: a grey, outlined or solid-ink badge must not be used to emphasise information or data. Information is blue, change is violet; lifecycle moves from ink and outline to blue; the outline stays only for a state of absence and P4; added and removed text is never green and red |
| 12  | `data-1` is blue; direction is green and red with a sign | Unchanged from the first design system                                                                                                          |
| 13  | Pattern surfaces (28 Nov 2026)           | The kit app shows agnostic pattern surfaces with neutral sample data, ported from ops: a landing page, guides three levels deep, an overview dashboard, charts, status lines, tables, flows and a map, a detail view and the colour reference ([Pattern surfaces](#pattern-surfaces)) |
| 14  | Series order beside health (28 Nov 2026) | Blue, orange, pink, plum (`data-1`, `data-2`, `data-5`, `data-13`); green, yellow and red are never series colours                                 |
| 15  | The primary button (28 Nov 2026)         | Solid black in light, white in dark; the theme red is for "needs you" only. Validation errors take the critical status colour                    |
| 16  | Themes shipped (28 Nov 2026)             | Two presets, `secretcity` (the default) and `kumo`, each in system, light and dark. Every pattern page works in all six                          |

### Where the kit departs from the drawings

The agreed page was drawn from stand-in values. Where the kit differs, it is declared here.

| What | The drawings | The kit | Why |
| --- | --- | --- | --- |
| A fourth health value | Three: Healthy, Degraded, Down | `unknown` as well, drawn as an outline with a muted dot | A thing that has not been checked is none of the three. It is a state of absence, so it takes the outline and no health colour |
| Good-scale step 1 | White text on `data-good` | Dark text (`data-on-fill`), 5.90 to 1 | White on that green is 3.35 to 1 and fails the 4.5 to 1 minimum for text |
| Dark chrome | `#0a0a0a`, a step off the ground | `#000000`, the same colour as the dark ground | The dark theme was kept as it was (decision 8). Dark header, footer and rail rows are 1.00 to 1 against the ground and are set apart only by the `line` hairline |
| Other dark and ink values | `#0b0b0b` ink, `#5b5b58` muted; dark `#f0efec`, `#a3a29b`, `#2c2c2c` | The design system's own: `#0a0a0a`, `#595959`; dark `#f5f5f5`, `#a6a6a6`, `#2e2e2e` | The drawings stood in for the tokens; the tokens did not change |
| Tints | `color-mix` at 14, 22 or 24 percent | Fixed values computed from the same mix on `surface` | A token is one value per mode, and the contrast test can check it |
| The frame's source | The chat's "pop-out page" | The root of the chat's origin | The setting is an origin, so the policy and the frame name the same thing. The chat serves what it wants there |
| Asset rows | Drawn as a grid | An HTML table with a fixed health column | A table keeps every column aligned by construction and reads as a table to assistive technology |
| Theme red in one view | Once | Can be twice: a page's "Needs you" and the count on the dock's closed rail | Both are "needs you". The rail's count shows only when the chat reports one |


The theme red is applied uniformly to the defined core elements (the brand mark, the active navigation marker, "needs you") and is not extended to any element that presents data, nor to a button.

## Changing the system

Change the design system first, then copy its `tokens.json` into the theme's folder, `packages/ui/themes/<brand.theme>/tokens.json`, and run `vp run tokens:generate`. That writes `tokens.css` (the variables and type classes), `tailwind-theme.css` (the Tailwind utilities, with off-brand palettes and shadows removed), `color-tokens.ts` (values for canvas charts), `theme-extension.css` (the theme's own `theme.css`) and the token block of this page. The `localAdditions` field in the JSON records anything the kit adds to the system. A new interface colour also needs a use line in `COLOUR_USE` in `tooling/design-system/generate-tokens.mjs`; its test fails until it has one.

To make the kit your own brand, add your own theme folder (below), then set `brand.family` in `service.yaml` to your own name. The rules on this page work for any palette with one accent.

## Themes

A theme is one folder, `packages/ui/themes/<id>/`, and `service.yaml` `brand.theme` names the one the app uses (no `brand.theme` means `secretcity`). Adding a theme is adding a folder: no other file changes, apart from the outputs the generators write, so a copy of the kit that carries its own theme takes kit releases without conflicts.

| File          | Required | What it holds                                                                                                                                         |
| ------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tokens.json` | yes      | Every token the kit's theme defines (`themes.test.ts` fails on a missing one); a theme may add its own                                               |
| `README.md`   | yes      | What the theme is, how its rules differ from the [Principles](#principles), and a `## Marks` section on who owns its marks                            |
| `theme.css`   | no       | Rules added after the kit's Kumo mapping, scoped to `[data-theme="secretcity"]` and written with design-system variables only; generated into `theme-extension.css` |
| `brand.mjs`   | no       | How the tile and app icons are drawn: `tile`, `icon` and `manifest` hooks (`tooling/brand/generate-brand.mjs` lists them); without it the letter tile |
| `marks/`      | no       | The theme's mark files, placed unaltered; the app puts them in the frame with `BrandMarksProvider` ([Brand marks](#brand-marks))                     |

- `data-theme="secretcity"` is the technical id of the kit's preset whichever theme fills it; `kumo` stays the unthemed preset. Nothing a person sees says secretcity under another theme.
- Every theme folder is held to the accessibility floor: `token-contrast.test.ts` runs the contrast pairs and badge looks for each one, in both modes.
- `tokens.json` `label` is the theme's name as people read it; `brand:generate` writes it to `APP_THEME_LABEL` in `apps/web/src/brand.ts`, and the admin theme switch and the Kumo pages show it. `service.yaml` `brand.credit` (`{ label, href }`, or `false` for none) is the footer credit, written to `KIT_CREDIT`; left out, the footer credits the secretcity dev kit.
- To switch theme: set `brand.theme`, run `vp run tokens:generate` and `vp run brand:generate`, then `vp run ready`. `vp run kit:init -- --theme <id>` does the same for a new app.
