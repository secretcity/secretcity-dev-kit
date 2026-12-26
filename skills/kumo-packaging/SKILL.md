---
name: kumo-packaging
description: How the kit's @secretcity/ui package wraps Cloudflare's Kumo components - the pinned version, the CSS layers that theme Kumo, the Content Security Policy setting for Base UI, and the override map - and how to upgrade Kumo or fix a component that looks off-brand. Use when a Kumo component looks wrong, you add a Kumo component the kit has not used, you edit secretcity-theme.css or secretcity-overrides.css, or you upgrade @cloudflare/kumo. Not for choosing colours or badges on a page (use ui-guidelines), not for token values (use design-system-theme).
summary: Wrap or upgrade Kumo components
---

# Kumo packaging

`@secretcity/ui` uses Kumo for every control and themes it in CSS, so components need no per-use styling. [`docs/kumo.md`](../../docs/kumo.md) holds the full layer list, the override table and the variable map; this skill is the procedure.

The tested pin is `2.22.0`. For responsive detail use `ReadingList` with Kumo `LayerDialog`. Verify Escape, filter retention, focus return and the phone sheet with the pinned release. Keep dashboard mappings scoped to `.sc-readings`.

## The pieces

- **Version pin.** `@cloudflare/kumo` is pinned once in the `catalog` of [`pnpm-workspace.yaml`](../../pnpm-workspace.yaml); packages refer to it with `catalog:`.
- **Theme.** [`packages/ui/src/secretcity-theme.css`](../../packages/ui/src/secretcity-theme.css) points every `--color-kumo-*` variable at a design-system token under `data-theme="secretcity"`. It holds `var()` references only.
- **Overrides.** [`packages/ui/src/secretcity-overrides.css`](../../packages/ui/src/secretcity-overrides.css) holds the rules a variable cannot express: no shadows, the badge font, the focus ring, motion, tab and meter colours.
- **Content Security Policy.** Base UI inserts inline `<style>` elements, which the policy forbids. `apps/web/src/main.tsx` wraps the app in `CSPProvider disableStyleElements`, and the one rule those elements carried lives in `apps/web/src/style.css`.
- **Override map.** The table in [`docs/kumo.md`](../../docs/kumo.md#the-override-map) lists each Kumo variable and its token. `tooling/design-system/kumo-variable-map.test.mjs` fails when the theme sets a variable the map lacks.

App code never touches these files: no `!important`, no `.kumo-*` selector, no `bg-kumo-*` utilities (BL-405).

## When a component looks wrong

1. Check the element sits under `data-theme="secretcity"`. Portals inherit it from `<html>`.
2. Find which Kumo variable it reads. If the theme does not map it, add a `var()` to `secretcity-theme.css` and a row to the map.
3. If the look comes from a utility class (a pill radius, a gradient), add one scoped rule to `secretcity-overrides.css` with the reason in a comment, and a row to the overrides table.
4. Check light and dark on the reference site's Kumo page for that component (https://kit.secretcity.dev/kumo/components).

## Add a Kumo component

1. Look at the `/kumo` pages and `docs/kumo.md` Per-component rules first; the theme may already cover it.
2. Import it per component (`@cloudflare/kumo/components/button`) to keep bundles small.
3. If the kit's reference site (https://kit.secretcity.dev; the kit repository holds it, an app does not) lacks a page for the component, say so in your report so the kit can add one.

## Upgrade Kumo

1. Change the version in the catalog of `pnpm-workspace.yaml`, then run `vp install`.
2. Run `vp run ready`. The variable-map test fails on a variable Kumo added or renamed.
3. Open every `/kumo` page (`/kumo`, `/kumo/components`, `/kumo/structure`, `/kumo/navigation`, `/kumo/metrics`, `/kumo/themes`) in light and dark. Kumo can rename a class an override matches, and that fails silently.
4. Reload each page with the policy in force and check the console: a new component may insert inline styles.
5. Update the version note at the top of the override map.

The `/kumo` pages are the regression check because the tests cannot see a selector that stopped matching; only a page that draws the component can.

## Done when

- `vp run ready` passes.
- Every `/kumo` page looks right in light and dark, with no Content Security Policy error in the console.
- Each new override has its row in `docs/kumo.md`.

## Never

- Never use `!important`, a `.kumo-*` selector or a colour literal in app code or in the theme.
- Never fix one app's page by editing `packages/ui`; the change is the kit's, with its table row.
- Never upgrade Kumo without opening the `/kumo` pages.
