---
type: decision
description: "The app's Alchemy stack owns the whole app, Worker included; production applies go through a plan code a person runs; Previews run in a separate Cloudflare account where CI may deploy and destroy only pr-<n> stages."
status: accepted
date: 2026-12-03
deciders: [maintainer]
supersedes: ["0001"]
tags: [decision, cloudflare, alchemy, safety, previews, access]
---

# Alchemy owns the app

This record sets safety policy for release 2.0. Code that deploys, applies, destroys or holds a Cloudflare credential must match it; where code and this record disagree, the code is wrong. It replaces [0001](0001-alchemy-app-resource-lifecycle.md).

## Context

- Under 0001, Alchemy owned the supporting resources (D1 databases, the state-export bucket, the Access application) and `cf deploy` or Workers Builds uploaded the Worker. That split needs a hand-off file (`apps/web/deployment.json`), generated binding types (`cf:types`), a two-pass first deploy (Access can only point at a Worker that exists) and a `KIT_WORKER_ID` passed between tools. Each hand-off is a place for the two tools to disagree.
- Alchemy 2.0 can declare a Vite-built Worker with its bindings (`Cloudflare.Website.Vite`) and infer the Worker's environment type from the stack (`Cloudflare.InferEnv`). One tool can now own the whole app.
- The maintainer decided on 3 Dec 2026, approving the 2.0 plan ([roadmap](../docs/roadmap/2.0.md)), that Alchemy owns and uploads the Worker in 2.0, that CI holds a Cloudflare credential so each pull request gets a Preview, that production applies stay a person's step, and that Previews run in a separate Cloudflare account.
- Alchemy's Cloudflare state store is a Worker in the account with its access token and encryption key in Secrets Store ([state](../docs/state.md)). A token that can upload Workers in an account can upload a Worker that binds those secrets and reads them. So any credential that can deploy a Preview in the production account can, in effect, read and rewrite production state. That is why Previews cannot share the production account.
- Alchemy creates its state store as a side effect of the first command that needs it, plans included, unless it runs non-interactively (`CI=true`) and the kit's scripts check for the store first.

## Decision

### 1. The stack owns the whole app

The app's Alchemy stack (`alchemy.run.ts`) owns, in each stage:

- **The Worker**, declared with `Cloudflare.Website.Vite`, built and uploaded by Alchemy. The Worker's environment type is `Cloudflare.InferEnv` of that declaration. `apps/web/cloudflare.config.ts`, `apps/web/deployment.json` and the generated `cf:types` output go away.
- **Its bindings**: every D1 database, bucket, namespace, queue and plain-text value the Worker reads is declared in the stack and bound there.
- **Its D1 migrations**, with exactly one applier per place: Alchemy applies `migrations/` to the remote databases as part of an apply; the kit's local script (`vp run infra:dev:migrate`) applies them to the local simulation for development. Nothing else applies migrations to a remote database (no `cf d1 migrations apply --remote`, no hand-run SQL).
- **Its Access application or applications**, declared from `service.yaml` `access` (who may sign in, the login method, the app's own hostname), in the production account only. Previews get sign-in another way (section 6).

`cf deploy` and Workers Builds no longer deploy the Worker. A repository connected to Workers Builds under 1.x is disconnected as part of moving to 2.0; the migration notes say how.

The Worker keeps failing closed: with no verified Access identity, or with `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` empty, every API request is refused. Where the Access application needs the Worker's id and the Worker needs the application's audience, the first apply may leave the Worker closed (503) until the audience is bound; it never leaves it open.

### 2. The state store is created only on purpose

The state store is created or upgraded only by `vp run state:bootstrap`, and a person runs it. `vp run infra:plan`, `vp run dev`, `vp run ready`, `vp run infra:drift` and every CI job run Alchemy with `CI=true` and check for the store before calling Alchemy; on an account without a current store they stop and say so. None of them ever creates or upgrades the store. `vp run state:check` (read-only) says whether the store is missing, current or outdated.

### 3. A retained backup outside every stack

`state:bootstrap` also creates one private R2 bucket per account, at account level, that belongs to no app stack. Because no stack declares it, no stack destroy can remove it. Before every production apply, the apply writes the stack's whole state to it as one dated JSON document, keyed by stack, stage and time; if that write fails, nothing is applied. The bucket holds decrypted state, so it stays private: no public access, no custom domain, no token that CI holds can write or delete it. Each app's own `<id>-infra-state` bucket from 1.x leaves the stack; the migration notes say how to keep its old exports.

### 4. The production path

1. `vp run infra:plan` runs Alchemy with `CI=true`, prints the plan, and prints a **plan code**: 12 characters derived from a hash over the plan, the commit and the stage. The same plan at the same commit for the same stage gives the same code; a change to any of the three gives a different one. The hash and how the plan is normalised before hashing are the apply work's to choose and document.
2. `vp run infra:apply <code>` is run by a person, never by an agent or CI. It:
   - refuses unless the working tree is clean and `HEAD` is `origin/main`;
   - plans again and refuses if the new code differs from the one given;
   - refuses a plan that destroys or replaces anything unless the person adds `--allow-destroy`;
   - exports the state to the retained bucket (section 3) and stops if that fails;
   - applies;
   - plans once more and fails loudly unless that plan is empty.
3. **Two applies at once.** The apply takes a lock for the stack and stage for its whole run, unless the state store already serialises writes so that a second apply cannot interleave with the first. The work that builds the apply finds out which is true for the pinned Alchemy release, writes the answer in [`docs/state.md`](../docs/state.md) with how it was checked, and adds the lock if the store does not serialise. The kit never relies on two people not pressing the button at the same time.
4. `vp run infra:drift` is a read-only plan that exits non-zero when the account differs from the stack.

There is no flag that answers yes for the person, and no unattended path to production.

### 5. Previews run in a separate account

- **A preview account.** Previews run in their own Cloudflare account, separate from production. A person creates it, turns on Zero Trust in it and runs `vp run state:bootstrap` there.
- **One CI credential, only there.** CI holds one Cloudflare API token, scoped to the preview account alone, valid for 90 days, with exactly these account permissions: Workers Scripts Edit, D1 Edit, Account Settings Read and Secrets Store Read. Nothing more: it cannot change Access, DNS, R2 or anything in the production account. A person creates it, stores it in their secret store and in the repository's CI secret, and replaces it before it expires. When it expires, Previews stop deploying; nothing else breaks.
- **Forks never receive it.** The Preview workflow deploys only for pull requests from branches of the repository itself. A pull request from a fork gets no Preview and never sees the secret: the workflow never uses `pull_request_target` (or any trigger that runs a fork's code with the repository's secrets) to deploy.
- **Only `pr-<n>` stages.** CI may deploy and destroy only stages whose name matches `^pr-\d+$`, and only in the preview account. On a pull request it deploys stage `pr-<n>` for that pull request's number; when the pull request closes, it destroys `pr-<n>` for that number and no other. The guard checks the stage name against the pattern and the account against the configured preview account before it calls Alchemy, and refuses otherwise. One job per stage runs at a time.
- **CI never touches production.** CI never plans or applies production, never holds a production credential, and never runs `state:bootstrap`.
- **Guards and the boundary.** A Preview deploy runs the pull request's own stack and workflow files, so anyone who can push a branch to the repository can change what the job does with the token. The stage and account guards stop mistakes; the account is what stops abuse. That is why the token is valid only in the preview account, which holds no production data, no production state and no credential for anything else.
- Preview stages declare no Access application (the token cannot create one) and are not exported to the retained bucket (the token cannot write R2). They are disposable: a destroyed stage is recreated by the next push.

### 6. Sign-in on Previews

A Preview must ask for sign-in like production, and the Worker must keep refusing requests without a verified Access identity. The CI token cannot create Access applications, so the sign-in in front of Previews is made once, by a person, in the preview account:

- **One Access application for every Worker in the preview account.** The person creates one self-hosted Access application with the destination `all_workers`, which Cloudflare documents as protecting the production and preview deployments of every Worker in the account, on `workers.dev`, routes and custom domains, including Workers created later ([Cloudflare Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), "Protect all Workers"). Each `pr-<n>` stage is its own Worker, so every Preview is behind Access from its first request, with nothing for CI to create. The destination `all_preview_workers` is not enough: it covers only Cloudflare's own preview deployments, which the kit does not use for `pr-<n>` stages.
- **Its policy** lets in the people who review Previews, using the account's login method. The Worker then applies the app's own lists from `service.yaml` `access` on top, as in production.
- **The state store stays reachable.** In the same step the person adds a Worker-level bypass for the preview account's state store Worker (`alchemy-state-store`), as Cloudflare documents under "Make a Worker public when all Workers are protected". The store authenticates every call with its own token; without the bypass Alchemy cannot reach it.
- **The audience is a plain value.** The application's audience tag and the preview account's team domain are not secrets. They are kept as plain CI variables (not secrets) and the `pr-<n>` stages bind them as the Worker's `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN`. If either is missing, the Preview deploys but refuses every API request, and `preview-verify` fails.
- **What CI cannot do.** A Worker-level Access application overrides the account-level one, but the CI token cannot create, change or bypass Access, so CI cannot open a Preview.
- **Limits.** Cloudflare documents that Worker-level Access does not support WebSocket upgrades today; the kit treats the account-level application the same until shown otherwise. An app whose Previews need WebSockets uses the alternative below.
- **The alternative, if `all_workers` is unavailable or unsuitable:** a preview zone the person owns, such as `preview.example.com`, with one self-hosted Access application over `*.preview.example.com`, and each `pr-<n>` stage served on `pr-<n>.preview.example.com`. That needs the CI token to attach custom domains in that zone (Zone Read, Workers Routes Edit), which is outside the four permissions above, so choosing it means a new decision record that widens the token for that one zone.

## Consequences

### What gets better

- One tool owns each app end to end: no hand-off file, no generated binding types, no second tool to drift from the first. A plan shows every change the apply will make, the Worker included.
- Every pull request gets a working Preview with its own databases, behind sign-in, without anyone deploying by hand.
- A production apply is pinned to the plan the person read: a different commit, stage or plan produces a different code, and the apply refuses it.
- State has a copy no stack can delete, written before each production apply.
- A leaked CI token reaches only disposable Previews in an account that holds no production data or state.

### What it costs

- Two Cloudflare accounts to run, each with its own state store, Zero Trust team and Access application.
- A token to replace every 90 days; Previews stop until it is replaced.
- Previews do not carry production data and are not backed up.
- Moving a 1.x app is a breaking change: Workers Builds is disconnected, `cloudflare.config.ts` and `deployment.json` go, the Worker moves under the stack, and the old export bucket leaves it. The 2.0 migration does what it can and stops with exact instructions where it cannot.
- Alchemy 2.0 is a beta. If `Cloudflare.Website.Vite` or `InferEnv` cannot express something an app needs, the kit records the gap and waits; it does not fork Alchemy.
- Like 0001, this is easy to change before a stack owns persistent resources and needs a state migration after.

### What stays a person's step

Agents and CI prepare these; a person runs them:

- every production apply (`vp run infra:apply <code>`), with `--allow-destroy` when the plan destroys;
- creating or upgrading a state store (`vp run state:bootstrap`), in each account;
- creating the preview account, its Zero Trust team, the `all_workers` Access application and the state store bypass;
- creating, storing and replacing the CI token;
- DNS changes and anything that makes an app public, such as a custom domain or an Access bypass for a public site;
- merging the pull requests that change this policy.
