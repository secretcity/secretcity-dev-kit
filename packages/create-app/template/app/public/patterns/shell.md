---
title: Shell parts
description: The shell parts no other page shows: avatars, callouts and the empty state.
path: /patterns/shell
section: Building blocks
source:
  - apps/web/src/pages/shell-page.tsx
skill: use-pattern-pages
---

# Shell parts

The shell parts no other page shows: avatars, callouts and the empty state.

Copy: `apps/web/src/pages/shell-page.tsx`.

Components from `@secretcity/ui`: `Avatar`, `AVATAR_SIZES`, `Callout`, `EmptyState`, `ProfileSection`, `BrandButton`.

Rules for every page: `docs/design-system.md` and `skills/ui-guidelines/SKILL.md`. For this page:

- Callouts are told apart by word and icon; only critical takes red.

## Avatar

`Avatar` in `AVATAR_SIZES`: square, showing the person's initials.

## Callouts

`Callout` with the kinds note, tip, warning and critical.

## Empty state

`EmptyState` with one action: say what is missing and how to add it.
