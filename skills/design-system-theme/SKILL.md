---
name: design-system-theme
description: Changes the kit's look at its source - the colours, type and spacing in tokens.json, the app name and tile letter in service.yaml, and the generated files that follow - or turns the kit into your own brand. Use when editing a theme under packages/ui/themes/, adding a theme, switching service.yaml brand.theme, running tokens:generate or brand:generate, fixing a tokens:check or brand:check failure, or asking whether the secretcity.dev marks may be reused. Not for using the tokens on a page (use ui-guidelines), not for Kumo overrides (use kumo-packaging).
summary: Tokens, app name, tile, rebrand
---

# Design-system theme

Colour values live in the selected theme's `tokens.json`, `packages/ui/themes/<brand.theme>/tokens.json` (the kit's own is [`themes/secretcity`](../../packages/ui/themes/secretcity/tokens.json)), and nowhere else. The name, tile and theme come from `service.yaml` `brand`. Everything else is generated, so you edit two sources and regenerate. [Themes](../../docs/design-system.md#themes) describes the theme folder.

Keep a tracked palette under its own declared theme path in `kit-app.json`. A v2.0 theme inherits the new reading roles from its own colours. Override only the roles you need and check selected rows and focus in both modes. In the secretcity.dev wordmark only the dot uses brand red, including on hover.

## Change the tokens

1. Edit the theme's `tokens.json`. Record anything the kit adds to the upstream system in its `localAdditions` field.
2. A new interface colour also needs a use line in `COLOUR_USE` in `tooling/design-system/generate-tokens.mjs`; its test fails until it has one.
3. Run `vp run tokens:generate`. It writes `tokens.css`, `tailwind-theme.css`, `color-tokens.ts`, `theme-extension.css` and the token tables in [`docs/design-system.md`](../../docs/design-system.md). Never edit those outputs.
4. Run `vp run tokens:check`. It fails when an output has drifted from the JSON.
5. Check the contrast pairs: `token-contrast.test.ts` fails under 4.5 to 1 for text and 3 to 1 for field edges, in both modes, for every theme folder. `themes.test.ts` fails when a theme leaves out a token the kit defines.
6. Open the reference site's colour and Kumo pages (https://kit.secretcity.dev/colour and https://kit.secretcity.dev/kumo/components) in light and dark.

`packages/ui/src/secretcity-theme.css` maps Kumo's variables to your tokens by `var()`, so a changed token reaches every Kumo component without further edits. See [`docs/kumo.md`](../../docs/kumo.md) for the map.

## Change the name or tile

1. Edit `service.yaml` `brand`: `name` is the display name, `tile` is one lowercase letter, `family` is the brand family.
2. Run `vp run brand:generate`. It draws the tile, favicons, app icons and web manifest from the bundled Inter font (or the theme's `brand.mjs`), and sets the page title in `apps/web/index.html` to the app name.
3. Run `vp run brand:check`. It fails when the SVGs or the manifest are stale.

A new app gets its identity in one step with `vp run kit:init` (see the `new-app` skill).

## Add or switch a theme

1. Make `packages/ui/themes/<id>/` with a `tokens.json` (start from a copy of `themes/secretcity/tokens.json`) and a `README.md` with a `## Marks` section. Add `theme.css`, `brand.mjs` or `marks/` only when the theme needs them.
2. Set `service.yaml` `brand.theme: <id>`.
3. Run `vp run tokens:generate` and `vp run brand:generate`, then `vp run ready`.
4. Never edit a kit file to make a theme work. If a theme needs a change outside its folder, that is a missing seam: change the kit, in the kit's repository, so every theme gets it.

## Make it your own brand

The code is MIT licensed. The secretcity.dev brand is not: [`NOTICE.md`](https://github.com/secretcity/secretcity-dev-kit/blob/main/NOTICE.md) reserves the name `secretcity.dev`, its wordmark and `s.` mark, and the `a.` tile and icons that this repository's own `brand:generate` run produced.

1. Add your own theme folder, as above.
2. Set `brand.family` in `service.yaml` to your own name, and pick your own `name` and `tile`.
3. Run `vp run tokens:generate`, `vp run brand:generate` and `vp run ready`.

Tiles generated with your own letter and family are yours. Keep the fonts' licence files (Inter, JetBrains Mono, Geist) beside the fonts. The kit ships no third-party logos; if you add one, you need its owner's permission (`NOTICE.md`).

The rules in [`docs/design-system.md`](../../docs/design-system.md#changing-the-system) work for any palette with one accent, so keep one red-equivalent for "needs you" and keep health green, yellow and red.

## Done when

- `vp run tokens:check` and `vp run brand:check` pass, then `vp run ready`.
- `/colour`, `/kumo` and `/components` look right in light and dark.
- For your own brand, no file still carries the secretcity.dev name, wordmark or the `a.` tile.

## Never

- Never edit `tokens.css`, `tailwind-theme.css`, `color-tokens.ts` or the generated icons by hand.
- Never put a colour literal in the theme or override files, or in a theme's `theme.css`; they hold `var()` references only.
- Never edit a kit file to fit one theme; put it in the theme's folder or add the seam to the kit.
- Never ship the secretcity.dev marks in an app that is not secretcity's.
