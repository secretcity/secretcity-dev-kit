---
title: Guides
description: How to build a page with the kit, from the frame down to a single figure.
path: /guides
section: Guides
source:
  - apps/web/src/pages/guides-pages.tsx
  - apps/web/src/lib/site-map.ts
  - apps/web/src/lib/navigation.ts
skill: ui-guidelines
---

# Guides

How to build a page with the kit, from the frame down to a single figure.

The guides are: Data display (`/guides/data-display`), Choosing a chart (`/guides/charts`) and Colour (`/guides/colour`).

Copy: `apps/web/src/pages/guides-pages.tsx` (`Guide`, `Lede`, `GuidesPage`).

Components from `@secretcity/ui`: `DocsLayout`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Put a guide in the site frame (`SiteFrame`), never in the app frame, and list it in `apps/web/src/lib/site-map.ts`: the navigation, footer and this edition derive from that entry.
- Wrap a guide in `Guide` and open it with `Lede` from `apps/web/src/pages/guides-pages.tsx`.
- Text stops at 72 characters a line.

## The guides

A card for each guide, listed from the site map: data display, choosing a chart and colour.

## Layouts

Every page sits in one of two frames. The site frame (`SiteFrame`, with `DocsLayout` for a guide) carries content read top to bottom: a top bar, a side navigation, the article and its contents. The app frame (`AppFrame`) carries data: a left rail, a 64 pixel header and footer, and the assistant dock on the right. Never mix them on one page. Text stops at 72 characters a line; data surfaces run to 1,280 pixels and then centre; at 375 pixels everything stacks and a wide table scrolls inside its own card.
