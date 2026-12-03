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
- Alchemy (2.0.0-beta.85) creates a missing state store, or upgrades an outdated one, whenever a command runs with `--yes`, whether or not `CI` is set; a deploy or destroy that cannot prompt needs `--yes`. `CI=true` only stops Alchemy from asking. The one thing that stops it creating or upgrading the store is a check the kit makes before it calls Alchemy.
- The Cloudflare state store in that release has no lease: it writes one key per request, and its Durable Object serialises each request, not a whole run.

## Decision

### 1. The stack owns the whole app

The app's Alchemy stack (`alchemy.run.ts`) owns, in each stage:

- **The Worker**, declared with `Cloudflare.Website.Vite`, built and uploaded by Alchemy. The Worker's environment type is `Cloudflare.InferEnv` of that declaration. `apps/web/cloudflare.config.ts`, `apps/web/deployment.json` and the generated `cf:types` output go away.
- **Its bindings**: every D1 database, bucket, namespace, queue and plain-text value the Worker reads is declared in the stack and bound there.
- **Its D1 migrations**, with exactly one applier: Alchemy applies `migrations/` to the remote databases as part of an apply, and to the local database under `alchemy dev` (`vp run dev`). The kit has no migration script of its own (`vp run infra:dev:migrate` is gone). Nothing else applies migrations anywhere (no `cf d1 migrations apply`, remote or local, no hand-run SQL).
- **Its Access application or applications**, declared from `service.yaml` `access` (who may sign in, the login method, the app's own hostname), in the production account only. Previews get sign-in another way (section 6).

`cf deploy` and Workers Builds no longer deploy the Worker. A repository connected to Workers Builds under 1.x is disconnected as part of moving to 2.0; the migration notes say how.

The Worker keeps failing closed: with no verified Access identity, or with `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` empty, every API request is refused. Where the Access application needs the Worker's id and the Worker needs the application's audience, the first apply may leave the Worker closed (503) until the audience is bound; it never leaves it open. A development build of the Worker signs every request in as a local admin, so Alchemy uploads only production builds, to every stage, and a test checks that the built Worker has no local identity.

_Amended 3 Dec 2026: migrations have one applier, Alchemy, locally under `alchemy dev` as well as remotely. The decision first named a local script for the local database; `alchemy dev` applies the migrations itself, so the script went, and the plan's author accepted the change on 3 Dec 2026. Only the migrations bullet above changed._

### 2. The state store is created only on purpose

Only `vp run state:bootstrap`, which a person runs, creates or upgrades a state store.

`vp run infra:plan`, `vp run infra:drift`, `vp run infra:apply` and the CI Preview deploy and destroy jobs each check, immediately before they call Alchemy, that the store is present and serves the version the pinned Alchemy expects (`STATE_STORE_VERSION`). If the store is missing or at another version, they refuse, say so and name `vp run state:bootstrap`; they never call Alchemy in that case. `vp run state:check` is the same check on its own: it is read-only and reports missing, current or outdated. All of them run Alchemy with `CI=true`, but that is not the guard; the version check is. Without it, a pull request that bumps Alchemy would upgrade the production store at the next apply.

`vp run dev` and `vp run ready` use local state and never call a Cloudflare account, so a fresh copy runs both with no account at all.

### 3. A retained backup outside every stack

`state:bootstrap` also creates one private R2 bucket per account, at account level, that belongs to no app stack. Because no stack declares it, no stack destroy can remove it.

- **A reserved name.** The bucket has one fixed name, chosen and documented by the state work, and the kit reserves it: a baseline rule refuses any stack resource with that name, because Alchemy adopts a resource of the same name that it finds and a later destroy would then delete it. The state work also considers an R2 bucket lock on the production account's bucket.
- **Exports.** Before every production apply, the apply writes the stack's whole state to it as one dated JSON document, keyed by stack, stage and time; if that write fails, nothing is applied.
- **Private.** The bucket holds decrypted state, so it stays private: no public access, no custom domain. No CI credential exists for the production account, so nothing CI holds can reach the production bucket. In the preview account, the CI token could upload a Worker that binds that account's bucket; that bucket holds nothing, because Preview stages are never exported.
- Each app's own `<id>-infra-state` bucket from 1.x leaves the stack; the migration notes say how to keep its old exports.

### 4. The production path

1. `vp run infra:plan` runs, from the same kind of fresh clone, Alchemy with `CI=true`, prints the plan, and prints a **plan code**: 12 characters derived from a hash over the plan, the commit, the stage, the Cloudflare account id and the stack name. The same plan, commit, stage, account and stack give the same code; a change to any of them gives a different one. The hash and how the plan is normalised before hashing are the apply work's to choose and document.
2. `vp run infra:apply <code>` is run by a person, never by an agent or CI. In this order, it:
   - refuses when the `CI` variable is set, or when standard input is not a terminal;
   - makes a fresh clone of the repository the retained bucket recorded for the stack, at the fetched tip of its branch (`main`; `release` for the reference stack), in a new temporary folder that is removed afterwards, and refuses unless the fetch and `git ls-remote` agree. The remote comes from the record in the retained bucket, which `service.yaml` `repository` must match, never from the working tree's git configuration; every git command runs without the person's or the system's git configuration. The person's own working tree is not required to be clean and its state (git configuration, index, refs, files) is not used (amended 3 Dec 2026: rounds 1 and 2 of the review showed that a working copy we do not control cannot be proved clean; `docs/design/guarded-apply.md`, "A fresh clone"). The checkout's own guard half, its `vp` and its `node_modules` stay trusted, like the person's ssh setup and `gh` sign-in, because whoever can write the checkout already runs code at `vp run`; the clone lives in a mode 700 folder under the user's cache, with no `node_modules` above it;
   - installs dependencies in the clone with the frozen lockfile and without running install scripts, and runs the rest of the apply from the clone;
   - checks the state store (section 2);
   - takes the lock (item 3);
   - plans again and refuses if the new code differs from the one given;
   - refuses a plan that destroys or replaces anything unless the person adds `--allow-destroy`;
   - shows the destructive migrations (below);
   - asks the person to type the stage name, and stops on anything else;
   - exports the state to the retained bucket (section 3) and stops if that fails;
   - applies;
   - plans once more and fails loudly unless that plan is empty;
   - releases the lock.
3. **Two applies at once.** The apply holds a lock on the stack and stage from the re-plan to the end of the final plan: an object in the account's retained bucket, keyed by stack and stage, written through the R2 S3 API or a Worker binding with `If-None-Match: *`, where that condition is atomic, so that only one writer can create it. While it exists, a second apply refuses and says who holds it and since when. Once it has taken the lock, the apply releases it on every exit, refusals and failures included; only a crash leaves one behind. A lock left by a crash is removed by a person after checking that no apply is running. A store that serialises single requests does not count as a lock; only a lease that spans a whole run would, and the Cloudflare store has none. The kit never relies on two people not pressing the button at the same time.
4. `vp run infra:drift` is a read-only plan that exits non-zero when the account differs from the stack.

**Destructive migrations.** A migration can lose data without the plan showing a destroy or replace: a pending migration that drops a table, for example, appears in the plan as an ordinary migration step. So `infra:plan` lists every pending migration by file name and marks one as destructive when, after SQL comments are stripped and without regard to case, it contains `DROP TABLE`, `DROP COLUMN`, `DROP VIEW`, `DROP INDEX`, `DROP TRIGGER`, `ALTER ... RENAME`, or a `DELETE` or `UPDATE` without `WHERE`. It prints a warning line for each one it marks, and says that the marking is a heuristic and every pending migration should be read. The contents of the migration files are part of the plan-code hash, so a migration edited after the plan changes the code. `infra:apply` shows the destructive list again before the person types the stage name. There is no automatic refusal: the person decides, and the R2 export taken before the apply is the recovery path. Preview stages are exempt from the warning.

There is no flag that answers yes for the person. The terminal, `CI` and typed-stage checks stop scripted and CI use of the apply; they cannot prove that a person is at the keyboard, so the rule that agents never run it stands beside them.

### 5. Previews run in a separate account

- **A preview account.** Previews run in their own Cloudflare account, separate from production. A person creates it, turns on Zero Trust in it and runs `vp run state:bootstrap` there.
- **Two CI secrets, both only for the preview account.**
  - A Cloudflare API token, scoped to the preview account alone, valid for 90 days, with exactly these account permissions: Workers Scripts Edit, D1 Edit, Account Settings Read and Secrets Store Read. It cannot change Access, DNS, R2 or anything in the production account.
  - An Access service token in the preview account, used only by `preview-verify` to pass the preview account's Access application (section 6). Its client secret is the secret; its client id is not, and the stages bind it as a plain value.
  - A person creates both, stores them in their secret store and in the repository's CI secrets, and replaces each before it expires. When either expires, Previews stop deploying or verifying; nothing else breaks.
- **Forks never receive them.** The Preview workflow deploys only for pull requests from branches of the repository itself. A pull request from a fork gets no Preview and never sees either secret: the workflow never uses `pull_request_target` (or any trigger that runs a fork's code with the repository's secrets) to deploy.
- **Only `pr-<n>` stages.** CI may deploy and destroy only the stage whose name is exactly `pr-${number}`, where `number` is the pull request's own positive integer, and only in the preview account. The guard checks the string in JavaScript with `/^pr-[1-9][0-9]*$/` (no `m` flag) and that it equals `pr-${number}`, checks the account against the configured preview account, and then passes the checked string to Alchemy as `--stage`. It never lets Alchemy take the stage from `ALCHEMY_STAGE`, an env file or its default. On a pull request it deploys that stage; when the pull request closes, it destroys that stage and no other. One job per stage runs at a time.
- **Only what the stage names.** Alchemy destroys what its state holds, and a resource with a fixed name is shared between stages. So every physical name in a `pr-<n>` stage (Worker, database and any other resource) contains the stage as a whole segment between `-` delimiters (as in Alchemy's default prefix `<stack>-<id>-<stage>-`), so `pr-1` never matches a name of `pr-12`. CI never passes `--adopt`, and the guard refuses a Preview plan that touches any Worker or resource whose physical name does not contain the stage as such a segment. That covers `alchemy-state-store` and every production name. Alchemy cuts names longer than 64 characters, which can cut the stage; the guard then refuses the plan, so a name that is too long fails closed.
- **The store check applies.** A Preview deploy or destroy runs Alchemy with `--yes`, so it checks the store first (section 2).
- **What Previews cannot hold.** With these four permissions, an app that declares a KV namespace, an R2 bucket or a Queue gets no Preview; the Preview job fails with a message that says why. Widening the token is a new decision record, as for the preview zone in section 6.
- **CI never touches production.** CI never plans or applies production, never holds a production credential, and never runs `state:bootstrap`.
- **Guards and the boundary.** A Preview deploy runs the pull request's own stack and workflow files, so anyone who can push a branch to the repository can change what the job does with the token. The stage, name and account guards stop mistakes; the account is what stops abuse. That is why the token is valid only in the preview account, which holds no production data, no production state and no credential for anything else.
- **Residual risk: the state store's script.** Workers Scripts Edit can overwrite any Worker in the preview account, including `alchemy-state-store`. Because that Worker has an Access bypass (section 6), someone who can push a branch could change the workflow to upload their own code under that name and serve it to anyone, without sign-in, on the preview account's `workers.dev` hostname, or delete the preview store. The name guard stops this happening by mistake, not on purpose. The kit accepts this risk because it is confined to the preview account, which holds nothing of value, and records it here. A service token in place of the bypass would remove it, but Alchemy 2.0.0-beta.85's store client sends only a bearer token, so that is not available; the kit revisits this when Alchemy can send an Access service token.
- **What `baseline-check` is, and is not.** The checker evaluates the stack with recorders in place of Alchemy and judges what the stack would create (BL-701 to BL-710). It is a guardrail against honest mistakes and against shapes it does not model; it fails closed on anything it cannot classify. It is not a security boundary against an author who sets out to fool it: a stack written to deceive it can detect the evaluator (the recorders, `BASELINE_CHECK_STACK_FILE`, the global mark `Symbol.for("secretcity.baseline-check.evaluating")`, the module hooks) and behave differently under it. The boundaries that hold are the three above: the separate preview account, where production's D1, Durable Object, R2 and queue ids do not exist; the CI token, which works only in that account; and the Preview guard and the guarded apply.

  A finding is ranked by that boundary. One that needs deliberately obfuscated app code, and is contained by the account boundary, is a note. These still block: honest code that goes wrong, crossing the account boundary, reaching the state store, a real run seeing `isEvaluation`, and a placeholder upload.

- **Disposable.** Preview stages declare no Access application (the token cannot create one) and are not exported (the token cannot write R2). A destroyed stage is recreated by the next push.

### 6. Sign-in on Previews

A Preview must ask for sign-in like production, and the Worker must keep refusing requests without a verified Access identity. The CI token cannot create Access applications, so the sign-in in front of Previews is made once, by a person, in the preview account:

- **One Access application for every Worker in the preview account.** The person creates one self-hosted Access application with the destination `all_workers`, which Cloudflare documents as protecting the production and preview deployments of every Worker in the account, on `workers.dev`, routes and custom domains, including Workers created later ([Cloudflare Access for Workers](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), "Protect all Workers"). Each `pr-<n>` stage is its own Worker, so every Preview is behind Access from its first request, with nothing for CI to create. The destination `all_preview_workers` is not enough: it covers only Cloudflare's own preview deployments, which the kit does not use for `pr-<n>` stages.
- **Its policies.** An allow policy lets in the people who review Previews, using the account's login method. A Service Auth policy lets in the one Access service token CI holds (section 5), so `preview-verify` can reach the Preview. The Worker then applies the app's own lists from `service.yaml` `access` on top, as in production.
- **The Preview identity.** Every `pr-<n>` stage binds `APP_ENV=preview` and the service token's client id as `PREVIEW_AGENT_CLIENT_ID`. Only then does the Worker map that service token to the seeded Preview agent; under any other `APP_ENV` it rejects service tokens. Production never binds `APP_ENV=preview` or a Preview agent client id: a baseline rule reads the stack and fails when the production stage binds `APP_ENV=preview` or any `PREVIEW_*` value.
- **The state store stays reachable.** In the same step the person adds a Worker-level bypass for the preview account's state store Worker (`alchemy-state-store`), as Cloudflare documents under "Make a Worker public when all Workers are protected". The store checks its own bearer token on every state request; without the bypass Alchemy cannot reach it. Section 5 records the risk this leaves.
- **The audience is a plain value.** The application's audience tag and the preview account's team domain are not secrets. They are kept as plain CI variables (not secrets) and the `pr-<n>` stages bind them as the Worker's `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN`. If either is missing, the Preview deploys but refuses every API request, and `preview-verify` fails.
- **What CI cannot do.** A Worker-level Access application overrides the account-level one, but the CI token cannot create, change or remove Access applications or policies, so CI cannot take Access off a `pr-<n>` Preview. It can overwrite the state store's script behind the existing bypass (section 5).
- **Limits.** Cloudflare documents that Worker-level Access does not support WebSocket upgrades today; the kit treats the account-level application the same until shown otherwise. An app whose Previews need WebSockets uses the alternative below.
- **The alternative, if `all_workers` is unavailable or unsuitable:** a preview zone the person owns, such as `preview.example.com`, with one self-hosted Access application over `*.preview.example.com`, and each `pr-<n>` stage served on `pr-<n>.preview.example.com`. That needs the CI token to attach custom domains in that zone (Zone Read, Workers Routes Edit), which is outside the four permissions above, so choosing it means a new decision record that widens the token for that one zone.

## Consequences

### What gets better

- One tool owns each app end to end: no hand-off file, no generated binding types, no second tool to drift from the first. A plan shows every change the apply will make, the Worker included.
- Every pull request gets a working, verified Preview with its own databases, behind sign-in, without anyone deploying by hand.
- A production apply is pinned to the plan the person read: a different commit, stage, account, stack or plan produces a different code, and the apply refuses it.
- State has a copy no stack can delete, written before each production apply, and two applies cannot run on one stage at once.
- A leaked CI secret reaches only disposable Previews in an account that holds no production data or state.

### What it costs

- Two Cloudflare accounts to run, each with its own state store, Zero Trust team and Access setup.
- Two CI secrets to replace before they expire; Previews stop until they are replaced.
- Previews do not carry production data and are not backed up. Apps that use KV, R2 or Queues get no Preview until a new record widens the token.
- The preview account's state store sits behind a bypass whose script the CI token can overwrite (section 5).
- Moving a 1.x app is a breaking change: Workers Builds is disconnected, `cloudflare.config.ts` and `deployment.json` go, the Worker moves under the stack, and the old export bucket leaves it. The 2.0 migration does what it can and stops with exact instructions where it cannot.
- Alchemy 2.0 is a beta. If `Cloudflare.Website.Vite` or `InferEnv` cannot express something an app needs, the kit records the gap and waits; it does not fork Alchemy.
- Like 0001, this is easy to change before a stack owns persistent resources and needs a state migration after.

### What stays a person's step

Agents and CI prepare these; a person runs them:

- every production apply (`vp run infra:apply <code>`), with `--allow-destroy` when the plan destroys, and removing a lock left by a crashed apply;
- creating or upgrading a state store (`vp run state:bootstrap`), in each account;
- creating the preview account, its Zero Trust team, the `all_workers` Access application with its allow and Service Auth policies, and the state store bypass;
- creating, storing and replacing the CI API token and the Access service token;
- DNS changes and anything that makes an app public, such as a custom domain or an Access bypass for a public site;
- merging the pull requests that change this policy.
