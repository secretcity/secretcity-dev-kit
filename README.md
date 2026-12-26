# secretcity-dev-kit

A baseline for building web apps on Cloudflare: React with Cloudflare's Kumo components, one design system, sign-in by Cloudflare Access that fails closed, and a guided deploy to your own account. Clone it and deploy the demo app in a few minutes, or start your own app from it, by hand or by asking a coding agent.

## Prerequisites

- A Cloudflare account. The free plan is enough: the kit uses Workers, D1, R2 and Cloudflare Access (free for up to 50 people).
- Zero Trust set up on that account, with a team name (Cloudflare dashboard, Zero Trust; the first visit asks for one).
- A workers.dev subdomain (dashboard, Workers & Pages; the first visit asks you to choose one).
- Vite+ (`vp`) from https://viteplus.dev/guide/. `vp install` then fetches the pinned Node.js 24.21.0 and pnpm 12.18.0 for you.
- [Copier](https://copier.readthedocs.io), only if you start your own app from the template (below).

## Clone and deploy

```sh
git clone https://github.com/secretcity/secretcity-dev-kit.git
cd secretcity-dev-kit
vp install
cp .env.example .env
```

Open `.env` and fill in `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (git ignores the file; the token's permissions are listed in [first deploy](docs/first-deploy.md)). Then plan and apply.

```sh
vp run state:bootstrap   # once per account: Alchemy's state store and a retained backup bucket
vp run infra:plan        # read-only; prints the plan and a 12-character code
vp run infra:apply ABCD-1234-EFGH   # yours alone: the code from the plan
```

`state:bootstrap` shows what it will create (Alchemy's state store, a small Worker that remembers what the kit created, and a private bucket for state backups) and waits for you to type `yes`. `vp run infra:plan` shows what production would change and prints a plan code. `vp run infra:apply <code>` applies exactly that plan, from a clean `origin/main`, after exporting the state, and asks you to type the stage name; it never runs unattended. When it finishes the app is at `https://<id>.<subdomain>.workers.dev`. Fill `cloudflare.accountId`, `access.teamDomain` and `access.adminEmails` in `service.yaml` first.

Open the address and sign in with the address you listed: Cloudflare Access emails you a one-time code. You land in the app, and `/admin/users` lists you as `admin`. Commit `service.yaml` afterwards if the deploy filled it in. [First deploy](docs/first-deploy.md) has the details and the check; [troubleshooting](docs/troubleshooting.md) covers what can go wrong. To work locally instead, `vp run dev` (Alchemy's local mode: no account, no credentials) signs you in as `admin@example.test`, and `/kumo` shows every component.

## Start your own app from the template

Copier copies the kit into a new folder and lets the app take later kit releases as a reviewable diff. `v2.1.1` is the current release tag and `git ls-remote --tags https://github.com/secretcity/secretcity-dev-kit.git` lists them.

```sh
copier copy --vcs-ref v2.1.1 https://github.com/secretcity/secretcity-dev-kit.git ./chores
cd chores
git init -b main
vp install
vp run kit:init -- --id chores --repository you/chores --name Chores --tile c
vp run ready
vp run dev
```

Copier makes a folder but not a Git repository, so `git init -b main` comes before `vp install` (its `prepare` script runs `vp config`, which sets up Git hooks). `vp run ready` runs every check; **done when** it passes on the untouched copy. Deploy it the same way as above, with `vp run infra:apply <code>`.

## Or ask your agent

Tell a coding agent to do the work for you. For example:

```text
Clone https://github.com/secretcity/secretcity-dev-kit.git, read AGENTS.md, and start a new app from
it called "Chores": a small app my family can use to track chores. Run `vp run ready`, have a
different model review your pull request and merge it yourself, then give me one release card with
the Preview, screenshots and the exact command for the step that changes my Cloudflare account. Do
not deploy it yourself.
```

[`AGENTS.md`](AGENTS.md) is written for the agent: how to start an app, where everything lives, which files are generated, and the only steps that come back to you: the production apply and any data migration. It also finds the kit's task skills in [`skills/`](skills) (`.claude/skills` links to it for Claude Code). Each skill ends in a check the agent must pass.

## What you get

| Area      | What the kit decides                                                                                                                                                                                               |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| App       | React 19 and [Kumo](https://github.com/cloudflare/kumo) on one Cloudflare Worker, built with Vite+                                                                                                                 |
| Design    | The secretcity.dev design system as generated tokens, a Kumo theme, a per-app letter tile and icons, and a chart palette: [design system](docs/design-system.md), [Kumo integration](docs/kumo.md)                 |
| Sign-in   | Cloudflare Access in front, with the people you list in `service.yaml`; the Worker verifies the Access token itself and fails closed                                                                               |
| Users     | A D1 user directory with admin and member roles, an admin page, and per-user light and dark preference                                                                                                             |
| Resources | Each app's [Alchemy](https://alchemy.run) stack owns its Worker, database and Access application; your own resources go in `infra/app.ts`; you review every plan                                                   |
| Deploys   | Two guarded commands, `vp run infra:plan` and `vp run infra:apply <code>`, with one plan you confirm; Previews are the stack's `pr-<n>` stages: [first deploy](docs/first-deploy.md), [delivery](docs/delivery.md) |
| Security  | A strict Content Security Policy with no inline scripts or styles, self-hosted fonts, and CI with a full-history secret scan                                                                                       |
| Assistant | The [assistant panel](docs/assistant.md): one frame from the assistant's origin, with an admin on/off switch                                                                                                       |
| Updates   | Copier-tracked releases, so apps take kit improvements as a reviewable diff                                                                                                                                        |

Read next: [first deploy](docs/first-deploy.md), [architecture](docs/architecture.md).

## Releases and docs

The current release is **2.1.1** (tag `v2.1.1`, 26 December 2026). Every release, what it contains and its migration steps are in the [CHANGELOG](CHANGELOG.md). Apps claim the minor they conform to in `service.yaml` `baseline.version`.

| Doc                                                                                    | Read it for                                                               |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [`docs/first-deploy.md`](docs/first-deploy.md), [`docs/state.md`](docs/state.md)       | Taking an app live; where Alchemy keeps its state                         |
| [`docs/troubleshooting.md`](docs/troubleshooting.md)                                   | Symptoms and fixes, costs and limits, upgrades                            |
| [`docs/baseline.md`](docs/baseline.md)                                                 | The contract: the `BL-*` rules every app keeps, including who may sign in |
| [`docs/architecture.md`](docs/architecture.md), [`docs/delivery.md`](docs/delivery.md) | Who owns which resource; Previews, promotion, secrets                     |
| [`docs/design-system.md`](docs/design-system.md), [`docs/kumo.md`](docs/kumo.md)       | Look and feel; Kumo overrides                                             |
| [`docs/assistant.md`](docs/assistant.md)                                               | The optional assistant panel                                              |
| [`docs/overlay.md`](docs/overlay.md)                                                   | A copy of the kit with its own theme and defaults (an overlay)            |
| [`skills/`](skills)                                                                    | Task skills for agents                                                    |
| [`docs/how-we-work.md`](docs/how-we-work.md)                                           | How changes are made                                                      |

## Finding a screen

For a dashboard, try the [service health pattern](https://kit.secretcity.dev/patterns/readings) and [recipe 9](docs/ui-patterns.md#9-linked-readings). The chart and sample records stay on the reference site. Codex discovers the app skills through repository-relative links in `.agents/skills/`. Their source is `skills/` and the generated [index](AGENTS.md) works with any editor.

## Taking a release

An app made with Copier takes a newer kit release as a reviewable diff. Work on a branch, never on `main`.

```sh
copier update --trust --vcs-ref v2.1.1
```

`--trust` lets Copier run the kit's update guard, a short check that stops the update before it writes anything when the app was detached from the kit. Without it Copier refuses to update. Copier merges the release into your files and stops at any conflict; resolve each one. Set `kit.tag` in `kit-app.json` to `v2.1.1`, keep your theme and app files, then run `vp install --frozen-lockfile` and `vp run agents:generate`. Then regenerate what the release may have changed, one command at a time.

```sh
vp run tokens:generate
```

You will see the design-token files rewritten (no change if nothing moved).

```sh
vp run brand:generate
```

You will see the brand files rewritten (no change if nothing moved).

```sh
vp run baseline:sync-migrations
```

You will see the baseline migration copies refreshed in `migrations/`.

Set `baseline.version` in `service.yaml` to the release you took. Run `vp run frame:generate`, `vp run build` and `vp run create-app:sync-template` before the check.

```sh
vp run ready
```

You will see every check pass. If `baseline-check` names a rule, follow the matching "Migrating an app on x" list in the [CHANGELOG](CHANGELOG.md) for each release since your app's version; the `align-app` skill walks through it. Review the diff and open a pull request; a person merges it.

## Words used here

| Word           | Meaning                                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Baseline       | The contract every app keeps: the `BL-*` rules in [`docs/baseline.md`](docs/baseline.md), checked by `baseline-check`    |
| The assistant  | Any assistant site the app's assistant panel frames; its origin is `frame.assistant.origin` in `service.yaml` (optional) |
| Asset register | An asset register; `frame.atlasUrl` is where asset names link to (optional, empty by default)                            |
| Access         | Cloudflare Access: the sign-in in front of your Worker; the Worker also checks its token itself                          |
| Access AUD     | The audience tag that names one Access application; the Worker accepts only tokens for its own                           |
| Alchemy        | The tool that declares and creates the app: its Worker, database and Access application; you review every plan           |
| Preview        | A copy of the app for one pull request (the stack's `pr-<n>` stage), with its own Worker and preview data                |
| Copier         | The tool that copies this kit into a new folder and later merges newer releases (needed only for derived apps)           |
| Vite+ (`vp`)   | The toolchain that installs, builds, checks and runs everything here                                                     |
| Kumo           | Cloudflare's component library, themed by the kit ([`docs/kumo.md`](docs/kumo.md))                                       |

## Licence

Code is MIT ([`LICENSE`](LICENSE)). The secretcity.dev name and marks are not; [`NOTICE.md`](NOTICE.md) explains what that means for your own app.
