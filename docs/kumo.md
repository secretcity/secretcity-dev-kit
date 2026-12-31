# Kumo integration

<!-- summary: How the kit wraps Kumo components -->

[Kumo](https://github.com/cloudflare/kumo) is Cloudflare's React component library, built on Base UI and Tailwind v4. The kit uses Kumo for every control and themes it to the [design system](design-system.md) in CSS, so components need no per-use styling. This page explains how the theme is layered, which Kumo defaults the kit overrides and why, and the rules for adding components.

## Shared controls in every app

Use the shared Kumo API for controls, states, accessibility and themes. Keep layout, navigation, domain policy and data in the app. A page can compose controls and attach business behaviour. It cannot ship a private button, badge, meter, toggle, library fork, copied stylesheet or fallback widget. The same rule applies to compiled templates and browser scripts.

If a capability is missing, send a minimal generic example to the core maintainers with the proposed API, initial and updated state, keyboard and accessible behaviour, light and dark appearance and size impact. Add a regression there. Replay the consumer case against the exact shared revision before adopting it. Keep the affected feature out until that works.

Run `vp run kumo:check` for the starter. Both CI hosts run it through `ready`. GitHub also compares changed sources in the merge against the pull request base. Existing findings can only remain at their original path and multiplicity. Removing one cannot fund a copy. There is no app waiver file. Other repositories can use the same [composite action](../tooling/kit/kumo/action.yml) pinned to a reviewed full commit in their verification job after checkout of the merge with at least two commits of history and Node setup. It needs no install or credentials.

`KUMO-01` checks source patterns for raw controls, substitute widget roles, local primitives, competing libraries, selection patches and internal control styles. Hidden form data and semantic document structure remain valid. This is a static check. Review dynamic rendering, visual equivalence and assistive technology behaviour separately. A finding includes the path, line and reason. Fix the composition or improve the shared detector with a regression test.

## How the layers fit

`apps/web/src/style.css` imports, in this order:

1. `@cloudflare/kumo/styles/tailwind`: Kumo's semantic tokens (`--color-kumo-*`) and component styles.
2. `tailwindcss`.
3. `@secretcity/ui/tokens.css`: the design-system variables (`--bg`, `--ink`, `--red`, `--data-1` ...), fonts and type classes. Light by default; dark under `data-mode="dark"` or the system preference.
4. `@secretcity/ui/tailwind-theme.css`: Tailwind utilities for every token (`bg-surface`, `text-ink-muted`, `bg-brand`, `fill-data-3`, `text-h2`), and removes Tailwind's off-brand palettes and every shadow, so an off-brand utility does not compile.
5. `@secretcity/ui/secretcity-theme.css`: under `data-theme="secretcity"`, points every Kumo token at a design-system variable. Kumo's buttons, inputs, tables and dialogs then draw in brand colours with no change to their markup.
6. `@secretcity/ui/secretcity-overrides.css`: the rules a variable cannot express (no shadows, the badge font, focus ring, motion, navigation type, meter and tab colours).
7. `@secretcity/ui/secretcity-components.css`: app patterns composed from the type styles (`.card`, `.data-table`, `.inverse-band`, `.num`).

The order matters: each layer overrides the one before it. Files 3 to 5 are generated or contain only `var()` references; colour values live in `tokens.json` alone. Files 5 to 7 live in `@secretcity/ui` and nowhere else: an app has no `!important` and no `.kumo-*` selector (baseline rule `BL-405`). `secretcity-theme.test.mjs` checks the shadow mapping and that the theme holds no colour literals; the test in `kumo-variable-map.test.mjs` fails when a variable in the theme is missing from the map below.

The document root carries two attributes (baseline rule `BL-403`), set by the app's root route (`src/routes/__root.tsx`) from the user's saved settings:

| Attribute    | Values                         | Meaning                                              |
| ------------ | ------------------------------ | ---------------------------------------------------- |
| `data-theme` | `secretcity` (default), `kumo` | Brand theme, or Kumo's own look for comparison       |
| `data-mode`  | `light`, `dark`                | The resolved mode; "system" resolves to one of these |

Both work on any element too, which is how the reference site's https://kit.secretcity.dev/kumo/themes previews all four combinations side by side.

## What the kit overrides, and why

Each override below is in `secretcity-overrides.css` or `secretcity-theme.css`, scoped to `data-theme="secretcity"`.

| Kumo default                                                                                                             | Override                                                                                                                                     | Reason                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Blue accents, gradient primary button                                                                                    | Solid `inverse`: black with white text in light, white with black text in dark                                                               | One accent, kept for "needs you"; no gradients; the theme red is never a button (28 Nov 2026)                                                                      |
| Shadows on cards, menus, dialogs                                                                                         | Removed (`--color-kumo-shadow-edge` and `-drop` are `transparent`, `box-shadow: none`); Kumo's `ring` edge redrawn as a 1px outline          | No shadows. Tailwind draws `ring` with box-shadow, so removing shadows would also remove those edges                                                               |
| Rounded and pill shapes (Meter, controls)                                                                                | Square; 4px on inputs and buttons                                                                                                            | Nothing rounder than `radius-md`, except a badge                                                                                                                   |
| `Badge` in the inherited font at weight 500, outline edge in the fill colour                                             | Kept as a pill; Inter at weight 600; outline edge in `line`                                                                                  | A badge is the one rounded shape, in the heading font. The typed wrappers in `@secretcity/ui` fix its colours                                                      |
| A bare `Badge` in Kumo's own fills: inverted by default, grey for `secondary`, and ink for every colour under this theme | Each fill routed to a tone: solid fills to `info`, tints and grey to `info-wash`, purple to `change`, the error tint to `data-critical-wash` | Grey is never emphasis, and no badge is solid ink. App code uses the wrappers (`BL-405`); this is the net under it                                                 |
| `LayerCard` surfaces with `rounded-lg` (4px)                                                                             | Square, `radius-0`                                                                                                                           | Cards, panels and tiles are `radius-0`; menus, popovers and dialogs keep `radius-md`                                                                               |
| `Table` rows with `even:bg-kumo-elevated`                                                                                | Even rows take the odd rows' ground (`--kumo-table-row-bg` reset too, for sticky cells); selected rows keep their tint                       | No zebra stripes                                                                                                                                                   |
| Switch with a blue track and thumb (neutral variant: grey)                                                               | On: `inverse` track; off: `line-strong` track; thumb `bg`; 2px corners                                                                       | Choices are ink, never blue or red                                                                                                                                 |
| Native radio, checkbox, range, progress with the browser's blue accent                                                   | `accent-color: var(--ink)` on the theme root                                                                                                 | Same ink as Kumo's own checked Checkbox and Radio                                                                                                                  |
| Control borders in `line`                                                                                                | `line-strong`                                                                                                                                | `line` is too faint to mark a control                                                                                                                              |
| Focus ring in brand blue                                                                                                 | 2px `red-text`, offset 4px                                                                                                                   | The design system's focus style                                                                                                                                    |
| Sidebar or menu active item with a fill                                                                                  | Ink text with a 2px theme-red marker on its left edge                                                                                        | `nav` style. The active navigation marker is one of the four places the theme red goes. `AppFrame`'s left rail and right dock are Kumo's `Sidebar` themed this way |
| Tab indicator in brand colour                                                                                            | Ink                                                                                                                                          | One red per view                                                                                                                                                   |
| Meter bar as a red pill                                                                                                  | Square bar in `data-1` on `surface-raised`                                                                                                   | A meter is data, and the theme red is never on data                                                                                                                |
| Sidebar, tab and menu text in Inter                                                                                      | Geist SemiBold 13px                                                                                                                          | `nav` style                                                                                                                                                        |
| Inline `<style>` elements from Base UI                                                                                   | Off, through `CSPProvider disableStyleElements` in `main.tsx`; the one rule they carried is in `style.css`                                   | The Content Security Policy allows no inline styles                                                                                                                |
| Motion                                                                                                                   | Colour and opacity only, 120ms; none under reduced motion                                                                                    | The design system's motion rule                                                                                                                                    |

## The override map

The workspace pins `@cloudflare/kumo` at 2.22.0. Use its per-component imports and keep the Tailwind source scan, theme order and CSP provider. The reading list uses `LayerDialog.Content` with an explicit focus return target. At phone widths Kumo presents a full-width sheet. Check the actual browser interaction with the reference package's `test:readings` command and inspect every Kumo page in light and dark after an upgrade.

Each preset sample on the theme page sets its own colour scheme and a matching token surface so its labels stay readable in the opposite page mode.

Within `.sc-readings` only, Kumo uses these overrides. Outside it the existing mappings below still apply.

| Kumo variables                                                                       | Corresponding reading roles                        |
| ------------------------------------------------------------------------------------ | -------------------------------------------------- |
| `--color-kumo-base`, `--color-kumo-elevated`, `--color-kumo-line`                    | `reading-surface`, `reading-plot`, `reading-line`  |
| `--color-kumo-focus`, `--color-kumo-tint`                                            | `reading-focus`, `reading-wash`                    |
| `--text-color-kumo-default`, `--text-color-kumo-subtle`, `--text-color-kumo-link`    | `reading-ink`, `reading-muted`, `reading-selected` |
| `--text-color-kumo-danger`, `--text-color-kumo-warning`, `--text-color-kumo-success` | `reading-fault`, `reading-warning`, `reading-good` |

Every Kumo variable the secretcity theme sets, and the design-system token it resolves to. The surfaces follow the layers in the design system: the page is `bg`, content sits on `surface` (white in light), and anything set into a card (an input, a neutral fill, a hovered row) takes `surface-raised`; Kumo's `recessed`, used for scrims and segmented tracks, is the `bg` ground. Colours flip with `data-mode` because the tokens do. The values are all `var()` references; the single exceptions are the shadow variables, set to `transparent` because the design system has no shadows.

#### Surfaces and lines

| Kumo variable               | Value                   | Token             |
| --------------------------- | ----------------------- | ----------------- |
| `--color-kumo-canvas`       | `var(--bg)`             | `bg`              |
| `--color-kumo-base`         | `var(--surface)`        | `surface`         |
| `--color-kumo-elevated`     | `var(--surface-raised)` | `surface-raised`  |
| `--color-kumo-recessed`     | `var(--bg)`             | `bg`              |
| `--color-kumo-tint`         | `var(--surface-raised)` | `surface-raised`  |
| `--color-kumo-contrast`     | `var(--inverse)`        | `inverse`         |
| `--color-kumo-overlay`      | `var(--surface-raised)` | `surface-raised`  |
| `--color-kumo-control`      | `var(--surface-raised)` | `surface-raised`  |
| `--color-kumo-interact`     | `var(--surface-raised)` | `surface-raised`  |
| `--color-kumo-fill`         | `var(--surface-raised)` | `surface-raised`  |
| `--color-kumo-fill-hover`   | `var(--line)`           | `line`            |
| `--color-kumo-line`         | `var(--line)`           | `line`            |
| `--color-kumo-hairline`     | `var(--line)`           | `line`            |
| `--color-kumo-focus`        | `var(--red-text)`       | `red-text`        |
| `--color-kumo-arrow-edge`   | `var(--line)`           | `line`            |
| `--color-kumo-arrow-stroke` | `var(--ink-muted)`      | `ink-muted`       |
| `--color-kumo-shadow-edge`  | `transparent`           | none (no shadows) |
| `--color-kumo-shadow-drop`  | `transparent`           | none (no shadows) |

#### Brand and status

| Kumo variable                 | Value                       | Token                |
| ----------------------------- | --------------------------- | -------------------- |
| `--color-kumo-brand`          | `var(--red)`                | `red`                |
| `--color-kumo-brand-hover`    | `var(--red-hover)`          | `red-hover`          |
| `--color-kumo-info`           | `var(--ink-muted)`          | `ink-muted`          |
| `--color-kumo-info-tint`      | `var(--surface)`            | `surface`            |
| `--color-kumo-warning`        | `var(--ink-muted)`          | `ink-muted`          |
| `--color-kumo-warning-tint`   | `var(--surface)`            | `surface`            |
| `--color-kumo-danger`         | `var(--data-critical)`      | `data-critical`      |
| `--color-kumo-danger-tint`    | `var(--data-critical-wash)` | `data-critical-wash` |
| `--color-kumo-success`        | `var(--ink)`                | `ink`                |
| `--color-kumo-success-tint`   | `var(--surface-raised)`     | `surface-raised`     |
| `--color-kumo-banner-info`    | `var(--surface)`            | `surface`            |
| `--color-kumo-banner-warning` | `var(--surface)`            | `surface`            |
| `--color-kumo-badge-blue`     | `var(--ink)`                | `ink`                |
| `--color-kumo-badge-green`    | `var(--ink)`                | `ink`                |
| `--color-kumo-badge-orange`   | `var(--ink)`                | `ink`                |
| `--color-kumo-badge-purple`   | `var(--ink)`                | `ink`                |
| `--color-kumo-badge-red`      | `var(--red)`                | `red`                |
| `--color-kumo-badge-teal`     | `var(--ink)`                | `ink`                |
| `--color-kumo-badge-inverted` | `var(--inverse)`            | `inverse`            |

#### Text

| Kumo variable                            | Value                       | Token                |
| ---------------------------------------- | --------------------------- | -------------------- |
| `--text-color-kumo-default`              | `var(--ink)`                | `ink`                |
| `--text-color-kumo-strong`               | `var(--ink)`                | `ink`                |
| `--text-color-kumo-subtle`               | `var(--ink-muted)`          | `ink-muted`          |
| `--text-color-kumo-inactive`             | `var(--ink-muted)`          | `ink-muted`          |
| `--text-color-kumo-placeholder`          | `var(--ink-muted)`          | `ink-muted`          |
| `--text-color-kumo-inverse`              | `var(--on-inverse)`         | `on-inverse`         |
| `--text-color-kumo-brand`                | `var(--red-text)`           | `red-text`           |
| `--text-color-kumo-link`                 | `var(--red-text)`           | `red-text`           |
| `--text-color-kumo-info`                 | `var(--ink-muted)`          | `ink-muted`          |
| `--text-color-kumo-success`              | `var(--ink)`                | `ink`                |
| `--text-color-kumo-danger`               | `var(--data-critical-text)` | `data-critical-text` |
| `--text-color-kumo-warning`              | `var(--ink-muted)`          | `ink-muted`          |
| `--text-color-kumo-badge-inverted`       | `var(--on-inverse)`         | `on-inverse`         |
| `--text-color-kumo-badge-neutral-subtle` | `var(--ink)`                | `ink`                |
| `--text-color-kumo-badge-orange-subtle`  | `var(--ink)`                | `ink`                |
| `--text-color-kumo-badge-teal-subtle`    | `var(--ink)`                | `ink`                |

#### Radius

| Kumo variable   | Value              | Token        |
| --------------- | ------------------ | ------------ |
| `--radius-none` | `0px`              | none (`0px`) |
| `--radius-xs`   | `var(--radius-sm)` | `radius-sm`  |
| `--radius-lg`   | `var(--radius-md)` | `radius-md`  |
| `--radius-xl`   | `var(--radius-md)` | `radius-md`  |
| `--radius-2xl`  | `var(--radius-md)` | `radius-md`  |
| `--radius-3xl`  | `var(--radius-md)` | `radius-md`  |

#### Neutral steps

| Kumo variable                  | Value                   | Token                                                                                                |
| ------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| `--color-kumo-badge-neutral`   | `var(--surface-raised)` | `surface-raised`                                                                                     |
| `--color-kumo-badge-secondary` | `var(--surface-raised)` | `surface-raised`; the badge override then turns the `secondary` badge to the information tint (blue) |
| `--color-kumo-neutral-25`      | `var(--bg)`             | `bg`                                                                                                 |
| `--color-kumo-neutral-50`      | `var(--surface)`        | `surface`                                                                                            |
| `--color-kumo-neutral-75`      | `var(--surface)`        | `surface`                                                                                            |
| `--color-kumo-neutral-125`     | `var(--surface)`        | `surface`                                                                                            |
| `--color-kumo-neutral-150`     | `var(--line)`           | `line`                                                                                               |
| `--color-kumo-neutral-750`     | `var(--line-strong)`    | `line-strong`                                                                                        |
| `--color-kumo-neutral-800`     | `var(--surface-raised)` | `surface-raised`                                                                                     |
| `--color-kumo-neutral-925`     | `var(--surface)`        | `surface`                                                                                            |
| `--color-kumo-neutral-950`     | `var(--surface-raised)` | `surface-raised`                                                                                     |
| `--color-kumo-neutral-975`     | `var(--surface-raised)` | `surface-raised`                                                                                     |
| `--color-kumo-neutral-1000`    | `var(--bg)`             | `bg`                                                                                                 |
| `--color-neutral-50`           | `var(--bg)`             | `bg`                                                                                                 |
| `--color-neutral-75`           | `var(--bg)`             | `bg`                                                                                                 |
| `--color-neutral-100`          | `var(--surface)`        | `surface`                                                                                            |
| `--color-neutral-150`          | `var(--surface-raised)` | `surface-raised`                                                                                     |
| `--color-neutral-200`          | `var(--line)`           | `line`                                                                                               |
| `--color-neutral-300`          | `var(--line-strong)`    | `line-strong`                                                                                        |
| `--color-neutral-400`          | `var(--ink-muted)`      | `ink-muted`                                                                                          |
| `--color-neutral-500`          | `var(--ink-muted)`      | `ink-muted`                                                                                          |
| `--color-neutral-600`          | `var(--ink-muted)`      | `ink-muted`                                                                                          |
| `--color-neutral-700`          | `var(--ink)`            | `ink`                                                                                                |
| `--color-neutral-800`          | `var(--ink)`            | `ink`                                                                                                |
| `--color-neutral-900`          | `var(--ink)`            | `ink`                                                                                                |
| `--color-neutral-950`          | `var(--inverse)`        | `inverse`                                                                                            |
| `--color-neutral-1000`         | `var(--inverse)`        | `inverse`                                                                                            |

#### Accent steps

| Kumo variable      | Value              | Token       |
| ------------------ | ------------------ | ----------- |
| `--color-blue-400` | `var(--red-text)`  | `red-text`  |
| `--color-blue-500` | `var(--red)`       | `red`       |
| `--color-blue-600` | `var(--red)`       | `red`       |
| `--color-blue-700` | `var(--red-hover)` | `red-hover` |
| `--color-blue-800` | `var(--red-text)`  | `red-text`  |
| `--color-red-400`  | `var(--red-text)`  | `red-text`  |
| `--color-red-500`  | `var(--red)`       | `red`       |
| `--color-red-600`  | `var(--red)`       | `red`       |
| `--color-red-700`  | `var(--red-hover)` | `red-hover` |

## Per-component rules

How each Kumo component looks under the theme, and what to do with it.

| Component                                            | Looks like                                                                                                                                                                                                                                    | Use it for                                                                                                                                                                        | Do not                                                                                                                   |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `Button`                                             | `primary` solid `inverse` with `on-inverse` text (gradient variables flattened; matched on Kumo's inline `--color-kumo-brand` style), `destructive` solid `data-critical`, `secondary` bordered `line-strong`, `outline`, `ghost`; 4px radius | `primary` once per view; `ghost` in toolbars and menus                                                                                                                            | Restyle with classes or add shadows. Use `BrandButton` for a default `primary`                                           |
| `Badge`                                              | A pill in Inter at weight 600. Kumo's own colour variants stay in ink; the tones come only from the wrappers                                                                                                                                  | Through `HealthBadge`, `SeverityBadge`, `GoodScaleBadge`, `LifecycleBadge`, `VersionBadge`, `CountBadge`, `KindBadge`, `InfoBadge`, `ChangeBadge`, `AbsentBadge`, `NeedsYouBadge` | Choosing a badge colour by hand; a grey, outlined or solid-ink badge on information; a square chip or a boxed code label |
| `Input`, `Textarea`, `Select`, `Combobox`            | 1px `line-strong` edge, 4px radius, `surface-raised` fill; focus ring `red-text`                                                                                                                                                              | Forms with a visible label above                                                                                                                                                  | Placeholders as labels; custom borders                                                                                   |
| `Checkbox`, `Radio`, `Switch`                        | `line-strong` edge; checked state in ink                                                                                                                                                                                                      | Choices                                                                                                                                                                           | Red checked states                                                                                                       |
| `Tabs`                                               | `underline` variant, ink indicator, `nav` type                                                                                                                                                                                                | Sub-sections of a page (Users and Roles); `SectionSubnav` wraps it for routes                                                                                                     | Brand-coloured indicators                                                                                                |
| `DropdownMenu`, `Popover`, `Dialog`, `LayerDialog`   | `surface-raised` ground, 1px edge, no shadow                                                                                                                                                                                                  | Menus, confirmations, short forms                                                                                                                                                 | Shadows; nested menus                                                                                                    |
| `Sidebar`                                            | Inactive `ink-muted`, active `ink` with a 2px red marker on its left edge, no fill; on `chrome`                                                                                                                                               | The left rail and the right dock, only through `AppFrame` (collapsible to icons, slides in under 768px)                                                                           | A sidebar of the app's own, or nested sub-menus: secondary navigation is `SectionSubnav` in the page                     |
| `LayerCard`, `Surface`                               | `surface` ground (white in light), `line` hairline                                                                                                                                                                                            | Grouping                                                                                                                                                                          | Nested cards more than one deep                                                                                          |
| `Meter`                                              | Square `data-1` bar on `surface-raised`                                                                                                                                                                                                       | Quota and progress                                                                                                                                                                | Theme-red or gradient bars                                                                                               |
| `Banner`, `Callout`                                  | Ink on `surface`; critical on `red-wash`                                                                                                                                                                                                      | Messages inline                                                                                                                                                                   | Colour per severity                                                                                                      |
| Charts                                               | ECharts core, colours from `palette`                                                                                                                                                                                                          | See the design system's Data displays                                                                                                                                             | Kumo's `ChartPalette`                                                                                                    |
| `Link`                                               | `red-text`                                                                                                                                                                                                                                    | Inline links                                                                                                                                                                      | Red for non-link text                                                                                                    |
| `Table`                                              | Header on `surface-raised`, row hover `surface-raised`, `line` dividers (see the override map)                                                                                                                                                | Tables of rows; `/admin/users` and `/kumo/components` use it                                                                                                                      |
| `Grid`, `GridItem`                                   | Layout only; no colour                                                                                                                                                                                                                        | Card grids on `/kumo`, `/kumo/metrics` and `/kumo/structure`                                                                                                                      |
| `Empty`                                              | Ink on `surface`, muted description                                                                                                                                                                                                           | The base of `EmptyState`                                                                                                                                                          |
| `Flow`                                               | Nodes on `surface`, edges in `line-strong`                                                                                                                                                                                                    | Process diagrams on `/kumo/structure`                                                                                                                                             |
| `Breadcrumbs`, `Tooltip`, `LinkButton`, `useSidebar` | Ink and `ink-muted`; `surface-raised` ground for the tooltip                                                                                                                                                                                  | Navigation helpers inside `AppFrame` and the demo pages                                                                                                                           |

For components outside the showcase, verify the installed export, its styles under both modes and its keyboard behaviour before adding it to a recipe.

### Form control accents

Every control that paints an accent, and the token it takes. None is blue and none is red except the focus ring.

| Control                             | Part           | Token                                                   |
| ----------------------------------- | -------------- | ------------------------------------------------------- |
| `Checkbox` (checked, indeterminate) | Box and edge   | `inverse` (Kumo `contrast`), tick `on-inverse`          |
| `Radio` (checked)                   | Ring and dot   | `inverse`, dot `surface`                                |
| `Switch` on                         | Track and edge | `inverse`                                               |
| `Switch` off                        | Track and edge | `line-strong`                                           |
| `Switch`                            | Thumb          | `bg`                                                    |
| `Slider`                            | Track, handle  | `surface`, `surface-raised`, `line` (no accent)         |
| `Meter`                             | Bar            | `data-1` on `surface-raised`                            |
| Native radio, checkbox, range       | Browser accent | `ink`, through `accent-color`                           |
| Any focused control                 | Focus ring     | `red-text`, 2px, offset 4px (the design system's focus) |

### Tabs: underline or segmented

Use `Tabs` with the `underline` variant for the sub-sections of a page: a settings or admin page split into Users and Roles, or Branding and Theme. Use the segmented control only for a small value toggle that changes how the page looks, not what it holds: colour mode (light, dark, system) is the one case. A switch between two sections is never segmented.

## Rules for components

- **Use Kumo first.** Look at the reference site's Kumo pages (https://kit.secretcity.dev/kumo/components) and Kumo's component catalogue before writing a control. A Kumo component styled by the theme beats a hand-made one styled by hand.
- **Import per component** (`@cloudflare/kumo/components/button`) to keep bundles small. Charts take an ECharts core instance; register only the chart types and components you use, as https://kit.secretcity.dev/kumo/metrics does.
- **Style with design-system utilities.** `bg-surface`, `text-ink`, `border-line`, `text-small`. Kumo's own `kumo-*` utilities (`bg-kumo-*`, `text-kumo-*`, `border-kumo-*`) still resolve under the secretcity theme, but app code uses the design-system utilities and `baseline-check` warns on the `kumo-*` ones (BL-405). Tailwind's palettes are removed except neutral, blue and red, which stay because Kumo is built from them and which resolve to brand values under the secretcity theme. Use tokens rather than palette classes or arbitrary hex values.
- **Variants for intent.** Button `primary` for the one main action, `secondary` or `outline` for the rest, `ghost` in toolbars. A badge goes through its typed wrapper, which fixes the variant and the colours; Kumo's own colour variants render in ink.
- **Health is a badge.** `HealthBadge` is a green, yellow or red pill with a dot and the word ("Healthy", "Degraded", "Down"); never the dot alone and never the word in plain ink. Severity is a `SeverityBadge` and starts at the danger red. Gains and losses use `text-data-good-text` or `text-data-critical-text` with ▲ or ▼, never colour alone.
- **Charts.** In the secretcity theme, pass colours from `palette` (`@secretcity/ui`), not Kumo's `ChartPalette`. Kumo's `TimeseriesChart` starts the y-axis at 0; for series that live far from 0, set the axis minimum from the data.
- **Shared wrappers** belong in `packages/ui/src` when two pages need the same composition. `BrandButton` is the example: a Kumo `Button` with the kit's defaults.

## When a Kumo component looks wrong

1. Check the element sits under `data-theme="secretcity"`. Portaled popovers and dialogs inherit it from `<html>`.
2. Inspect which `--color-kumo-*` or `--text-color-kumo-*` variable it reads. If the theme does not map it, add the mapping to `secretcity-theme.css` as a `var()` to a design-system token.
3. If the look comes from a utility class rather than a variable (a pill radius, a gradient), add a scoped rule to `packages/ui/src/secretcity-overrides.css` (a change to the kit, not to one app; BL-405 forbids `!important` and `.kumo-*` selectors in app code), with the reason in a comment, and add a row to the table above.
4. Check light and dark, and the `/kumo` page for that component, before you finish.

## Upgrading Kumo

Kumo is pinned in `pnpm-workspace.yaml`. After an upgrade, run `vp run ready`, then open every `/kumo` page in both modes: Kumo can rename its CSS variables or class names, and an override that no longer matches fails silently. Rebuild and reload each page under the Content Security Policy too: a new component may start inserting inline styles.
