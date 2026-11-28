---
type: decision
description: "Baseline 0.5.0 standardises routing on TanStack Router, bootstraps monorepo apps with a Vite+ generator while Copier stays for standalone apps, and upgrades the whole pinned stack through baseline releases."
status: accepted
date: 2026-11-08
deciders: [maintainer]
supersedes: []
tags: [decision, baseline, routing, vite-plus, upgrades]
---

# Routing, app bootstrap and upgrades (baseline 0.5.0)

## Context

- The kit template and three apps built on it each route with a hand-written pathname map; inbox uses React Router 8 in framework mode with SSR on but no loaders or actions. Every app solves routing differently, and none has typed routes or search params.
- New apps start from the kit with `copier copy` and `kit:init`. Vite+ (`vp create`) supports generators registered in `vite.config.ts` and org template manifests, but has no update path for existing apps; Copier's `.copier-answers.yml` and `copier update` are the update path. Vite+ has no "profiles" feature.
- The stack is pinned to prereleases that move fast (Alchemy 2.0 beta, Effect 4 RC, `cf` beta, the Cloudflare Vite plugin 2.0 beta). The maintainer wants upgrades taken eagerly, governed by releases.

## Decision

1. **Routing: TanStack Router** (`@tanstack/react-router` with the Vite router plugin, file-based routes, typed search params) for every baseline web app, as an SPA served from Workers static assets. The kit template and those three apps move in 0.5.0; inbox moves after them (it has no server data loading to replace). TanStack Start is not adopted: no app needs SSR. A new rule (BL-407) requires the router.
2. **Bootstrap: two doors, one source.**
   - Inside a monorepo that vendors the baseline: a baseline package `@secretcity/create-app` (a Vite+/Bingo generator) registered in the root `vite.config.ts` `create.templates`. `vp create app` writes `apps/<name>` wired to the vendored packages (`workspace:*`, `catalog:`), with `service.yaml`, `cloudflare.config.ts`, Alchemy stack, Workers Builds entry and AGENTS.md, and passes `ready` untouched.
   - Standalone: `copier copy --vcs-ref <tag>` of the kit, and `copier update` to take later releases.
     Both read the same template sources in the kit, so a release updates both.
3. **Upgrades through releases.** Every baseline minor release takes the latest versions of the pinned stack (including prereleases we already depend on), in batches that move together (Alchemy with Effect; Vite+, Vite and the Cloudflare Vite plugin; `cf`), proves them with `ready`, `baseline:check`, `baseline:portable`, a Preview verification of the template and each consumer's `ready`, and records them in `CHANGELOG.md`. Consumers move by `baseline:sync`/`copier update` in their own PR.

## Consequences

- 0.5.0 is a breaking minor release (router, a package rename, upgraded pins). Its CHANGELOG carries migration notes and `skills/align-app` covers the router move.
- The generator becomes the fastest path for agents (`skills/new-app` uses it in the monorepo); Copier answers stay authoritative for standalone apps.
- Upgrade breakage is caught in the kit before consumers see it, not in production.
