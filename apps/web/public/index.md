---
title: Home
description: What the kit is, the rules it never breaks, how to start, the skills and the pattern pages to copy.
path: /
section: Kit
source:
  - AGENTS.md
  - docs/baseline.md
  - docs/design-system.md
  - apps/web/src/lib/kit-guide.ts
  - apps/web/src/pages/home-page.tsx
skill: new-app
---

# secretcity dev kit

A baseline for web apps on Cloudflare Workers, written for coding agents and the people who work with them.

React and Kumo, Cloudflare Access sign-in checked by the Worker, a D1 user directory and Alchemy for supporting resources.

Every change takes this path:

1. Skill: Load the one that fits. (An agent runs it)
2. vp run ready: Checks, tests, baseline rules. (An agent runs it)
3. Pull request: One change, one branch. (An agent runs it)
4. Verified Preview: Proved by preview-verify. (An agent runs it)
5. A person deploys: Runs vp run deploy, types yes. (Waits for a person)

## The rules

5 rules that never change. The rules are in AGENTS.md; the baseline rules that check them are defined in docs/baseline.md (BL-1xx to BL-6xx) and docs/delivery.md (BL-7xx). Where no baseline rule checks a rule, or only part of it, the table says so.

| Rule | Checked by | Lives in |
| --- | --- | --- |
| The Worker trusts an identity only after verifying the Access JWT, and fails closed when ACCESS_TEAM_DOMAIN or ACCESS_AUD is empty. | BL-501: Every request handler authenticates with authenticateAccessRequest; empty ACCESS_TEAM_DOMAIN or ACCESS_AUD fails closed. BL-502: ACCESS_TEAM_DOMAIN matches service.yaml and has the Access team-domain shape. | `apps/web/worker/entry.ts` |
| No secret goes in the repository, in cloudflare.config.ts or in a VITE_* variable. Values live in the ignored .env and in Worker secrets. | BL-705: That .env, .alchemy/, .dev.vars and .cloudflare/ are gitignored. Review: no automatic check that a secret is absent from files, cloudflare.config.ts or VITE_* variables. | `skills/manage-state-and-config/SKILL.md` |
| The Content Security Policy allows only same-origin scripts, styles and fonts. Add a third-party origin only when the person asks for that integration. | BL-505: _headers serves the baseline policy: same-origin scripts, styles, fonts and images, and framing limited to one origin. Review: whether the person asked for a third-party origin. | `apps/web/public/_headers` |
| A person deploys. You run vp run ready and vp run infra:plan; they run vp run deploy and type yes. You never merge, deploy or run anything against their Cloudflare account. | BL-504: The infra:plan and infra:deploy scripts exist. BL-703: The delivery scripts exist and run cf, deploy included. Review: no automatic check that an agent never deploys or merges. | `skills/deploy/SKILL.md` |
| Every change goes through a pull request and a verified Preview. | BL-703: The preview:deploy and preview:verify scripts exist. BL-706: The Workers Builds trigger is declared; a manual check in this kit, which has no builds file. Review: no automatic check that a change went through a pull request. | `skills/ship-change/SKILL.md` |

## Start

Paste one into your coding agent. Replace what is in angle brackets.

### Start a new app

Skill: `new-app`

```text
Start a web app called <app name> from the secretcity dev kit: <one line on what it is for>. Load the new-app skill and follow it. Run `vp run ready` before you hand back. Never deploy or merge.
```

### Start a headless Worker

Skill: `new-service`

```text
Start a headless Worker called <service name> that <what it does>. Load the new-service skill and follow it. Run `vp run ready` before you hand back. Never deploy or merge.
```

### Add a page

Skill: `add-page`, then `use-pattern-pages`

```text
Add a page at <path> that answers <the question it answers>. Load the add-page skill, then use-pattern-pages to copy the nearest pattern page. Run `vp run ready` before you hand back. Never deploy or merge.
```

### Add a resource

Skill: `add-resource`

```text
Add <a D1 table, R2 bucket, KV namespace or Queue> for <what it stores>. Load the add-resource skill and follow it. Run `vp run infra:plan` and show me the plan. Run `vp run ready` before you hand back. Never deploy or merge.
```

### Ship a change

Skill: `ship-change`

```text
Ship the change on this branch. Load the ship-change skill: open the pull request and get a verified Preview. Run `vp run ready` before you hand back. Never deploy or merge.
```

### Verify a Preview

Skill: `verify-preview`

```text
Verify the Preview at <Preview URL>. Load the verify-preview skill and post its report. Run `vp run ready` before you hand back. Never deploy or merge.
```

### Align an app with a release

Skill: `align-app`

```text
Bring <app name> onto kit release <version>. Load the align-app skill and fix the baseline rules in order without touching live-state names. Run `vp run ready` before you hand back. Never deploy or merge.
```

### Hand over a deploy

Skill: `deploy`

```text
Prepare the deploy of <app name>. Load the deploy skill, run `vp run ready` and `vp run infra:plan`, then tell me exactly what to run. I run `vp run deploy` myself. Never deploy or merge.
```

### Change the theme

Skill: `design-system-theme`

```text
Change <the colours, the app name or the tile> to <what you want>. Load the design-system-theme skill, edit the source and regenerate. Run `vp run ready` before you hand back. Never deploy or merge.
```

## Skills

15 skills. Load the one that matches the task before you start; each has a done-check.

| Skill | Load it to |
| --- | --- |
| `new-app` | Start a web app from the kit |
| `new-service` | Start a headless Worker |
| `add-page` | Add a screen, form, table or chart |
| `use-pattern-pages` | Draw any screen: copy a pattern page |
| `ui-guidelines` | Colour, badges, icons, names, voice |
| `kumo-packaging` | Kumo looks off-brand, or upgrade Kumo |
| `design-system-theme` | Tokens, app name, tile, rebrand |
| `assistant-panel` | Connect an assistant to the panel |
| `add-resource` | Add a D1 table, R2, KV or Queue |
| `manage-state-and-config` | State, stages, migrations, secrets |
| `deploy` | Hand a deploy to the person |
| `ship-change` | Pull request and verified Preview |
| `verify-preview` | Prove a Preview works |
| `align-app` | Bring a running app onto a release |
| `release-baseline` | Maintainer, optional: cut a kit release |

## Patterns

Pages to copy from. Open the one that answers your question, then copy its file.

- [Overview](/patterns.md) (`/patterns`): Everything at a glance: what needs you, the overall state, six figures, the map, then the groups. Detail is one click or one hover away. The data is a neutral sample. Copy `apps/web/src/pages/patterns-overview-page.tsx`.
- [Charts](/patterns/charts.md) (`/patterns/charts`): One form per question. Single measures in the first data colour, categories in the order beside health, states in health colours. Copy `apps/web/src/pages/patterns-charts-page.tsx`.
- [Status](/patterns/status.md) (`/patterns/status`): Line status: one row per thing, its state in a badge, its history in a strip; hourly states, activity, a timeline and a lifecycle. Copy `apps/web/src/pages/patterns-status-page.tsx`.
- [Tables](/patterns/tables.md) (`/patterns/tables`): Tables: dense, sortable and calm. Colour only where a row needs a look. Copy `apps/web/src/pages/patterns-tables-page.tsx`.
- [Detail view](/patterns/detail.md) (`/patterns/detail`): One thing in depth: its state, figures, latency against target, the rollout, 90 days and its history. Copy `apps/web/src/pages/patterns-detail-page.tsx`.
- [Flows and map](/patterns/flows.md) (`/patterns/flows`): Where things are and how they move: a map for place, a pipeline for sequence. Copy `apps/web/src/pages/patterns-flows-page.tsx`.
- [Components](/patterns/components.md) (`/patterns/components`): Every badge kind, the standard forms, a form with validation and the asset table, on neutral sample data. Copy `apps/web/src/pages/components-page.tsx`.
- [Shell parts](/patterns/shell.md) (`/patterns/shell`): The shell parts no other page shows: avatars, callouts and the empty state. Copy `apps/web/src/pages/shell-page.tsx`.
- [Kumo components](/kumo.md) (`/kumo`): Kumo in place, themed by the kit: structure, navigation, components, and graphics and metrics, and the regression check for an upgrade. Copy `apps/web/src/pages/kumo-page.tsx`.

## What the platform does not do

- **Behind Access sign-in.** Every path, the Markdown and llms.txt included, sits behind the app's Access application. An agent outside a browser session reads them only with an Access service token, as preview-verify does. An agent working in the repository reads the same facts from AGENTS.md, docs/ and skills/.
- **No server rendering.** The HTML is a shell and the pages render in the browser, so Cloudflare's Markdown for Agents, which converts HTML at the edge on a paid zone, has nothing to convert. The Markdown is built ahead and served as static files.
- **Clipboard needs a secure context.** The clipboard works only over HTTPS or localhost and after a click. Where it is refused, Copy as Markdown says so and Open as Markdown still works. The Markdown buttons fetch from the same origin, so they need no policy change.
- **Static files are not role-checked.** The Markdown files are static assets and the Worker does not check roles for them, as for the JavaScript bundle. Never put anything in them that the bundle may not hold.

## For agents

Markdown for every guide and pattern page, written for agents.

- `/llms.txt`: the index, in the llms.txt format
- `/llms-full.txt`: every page in one file
- `/index.md`: this page; any other page is its path with `.md`, for example `/guides/colour.md`

An address that holds no file answers with the app's HTML page, not an error, so take paths from llms.txt and do not guess them.

Read these repository files first:

- `AGENTS.md`: The rules that never change and the skills table
- `docs/baseline.md`: The contract every app keeps, rule by rule
- `docs/design-system.md`: Tokens, components and the pattern pages to copy
