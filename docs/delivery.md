# Delivery: state, config, previews and promotion

<!-- summary: Build, preview and promote a change -->

Part of the [baseline](baseline.md) (rules `BL-7xx`). One pathway for every app and service on one Cloudflare account: a change is built, previewed, verified by an agent on its Preview, reviewed by a different model, and merged by the agent (a merge to `main` deploys nothing). It reaches production only when a person applies it from one release card that shows the Preview, screenshots and the integration impact in plain words, never code; a data migration gets its own card. Nothing reaches production any other way.

## Tools

| Job                                                                               | Tool                                                                                                                                                                                                                                                                  | Never                                                                                                                     |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Develop, build, deploy, preview a Worker                                          | The app's Alchemy stack (`alchemy.run.ts`): `vp run dev` runs `alchemy dev`; `vp run build` runs Vite; a person runs `vp run infra:apply <code>`; a Preview is the stack's `pr-<n>` stage                                                                             | Wrangler, or any other tool that uploads the Worker outside the stack                                                     |
| Supporting resources (D1, R2, KV, Queues, Access apps, zones, Pipelines, Logpush) | The same Alchemy stack: the kit's resources in `alchemy.run.ts`, yours in `infra/app.ts`, stage `prod` ([baseline §6](baseline.md#6-configuration-alchemy))                                                                                                           | Creating a resource by CLI or dashboard "to adopt later"                                                                  |
| D1 schema                                                                         | numbered files in `migrations/`, applied by Alchemy's D1 resource (locally under `vp run dev`, remotely on a person's deploy)                                                                                                                                         | Editing or renaming an applied migration ([immutable](#applied-migrations-are-immutable))                                 |
| Secrets                                                                           | The ignored `.env` file for local and deploy credentials; a Worker secret is bound in `infra/app.ts` with `context.secret("NAME")` and read from the person's environment at deploy; a secret manager is optional ([Using a secret manager](#using-a-secret-manager)) | Secrets in `service.yaml`, `alchemy.run.ts` as plain text, vars, `VITE_*`, Git, or Alchemy inputs that are not `Redacted` |
| Account reads (logs, metrics, state)                                              | `cf` read commands (a person's tool, not a kit dependency); logs through `cf observability telemetry query`                                                                                                                                                           | Live log streaming tools that need Wrangler                                                                               |

Commits come only from people and the agents working for them, through whoever manages the branches and the pull request queue. No tool commits, pushes or syncs on its own: turn off any auto-commit or auto-sync feature on every machine and repository.

## State

| State                           | Lives in                                                                                                                                                                                                                                                                                                                                      | Owner                                                                                                                     |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Alchemy state                   | of record: the `alchemy-state-store` Worker in your own account (one per account; Durable Object storage, values AES-encrypted); backup: `vp run infra:apply <code>` exports the stack's state to the account's retained, private R2 export bucket (made by `vp run state:bootstrap`, in no app stack) before every apply ([state](state.md)) | Alchemy; never edited by hand                                                                                             |
| D1 migration history            | each database's migration table, written by Alchemy's D1 resource                                                                                                                                                                                                                                                                             | migration files in Git                                                                                                    |
| Worker versions and deployments | Cloudflare (versions, deployments)                                                                                                                                                                                                                                                                                                            | the Alchemy stack                                                                                                         |
| Secrets                         | The ignored `.env` file for local and deploy credentials; a Worker secret is bound in `infra/app.ts` with `context.secret("NAME")` and read from the person's environment at deploy; a secret manager is optional ([Using a secret manager](#using-a-secret-manager))                                                                         | Secrets in `service.yaml`, `alchemy.run.ts` as plain text, vars, `VITE_*`, Git, or Alchemy inputs that are not `Redacted` |
| Local dev state                 | `.alchemy/`, `.dev.vars`, `.env`                                                                                                                                                                                                                                                                                                              | never committed (`git check-ignore` before adding a new folder)                                                           |

### Applied migrations are immutable

A migration file that has been applied is recorded by name and by content hash in the database's migration table by Alchemy's D1 resource. Alchemy refuses to deploy over a changed applied file (`RewrittenMigrationHistoryError`), even for a comment, and a local database under `vp run dev` keeps its own history the same way. So:

- Change a schema with a new forward migration (`9004_…` for the next baseline migration, the next free number below 9000 for an app's own). Never edit or renumber an applied file.
- The kit pins the SHA-256 of every baseline migration a release shipped (`packages/app-worker/src/released-migrations.test.ts`); a release that touches one fails that test. Add a new file's hash when it ships.
- If an app applied an older copy of a baseline file (one word different), the fix is operator work on the live database: set the recorded hash to the released file's hash, then deploy. Nothing in the schema changes.

### State store upgrades

The store Worker (`alchemy-state-store`, or the name `service.yaml` `alchemy.stateStore.workerName` sets) is behind after a kit release that takes a newer Alchemy (v7 to v8 with 2.0.0-beta.85). Nothing upgrades it on its own: `vp run state:check` says `outdated`, plans and deploys stop and name the command, and only `vp run state:bootstrap` upgrades it, after a typed yes, keeping the state in place. Take the export before you take the new Alchemy: run `vp run state:export` on the kit release you already use, while the store is still current. After the upgrade, an outdated store cannot be exported (the kit refuses to read it), so the copy to fall back on is that one, or the last deploy's. Other machines need nothing: the store's address is found again from the account.

## Environments

| Lane        | Built from                                                                                  | URL                                            | Data                                                                       | Who uses it                                   |
| ----------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------------------------------------- | --------------------------------------------- |
| Local       | the working tree, `vp run dev` (`alchemy dev`)                                              | `localhost`                                    | local emulation of D1 and every other binding, state under `.alchemy/`     | the agent while building                      |
| **Preview** | the stack's `pr-<n>` stage for a pull request                                               | `<id>-pr-<n>.<subdomain>.workers.dev`          | resources named for the stage (`<id>-users-pr-<n>`), never production data | the agent's verification, then the reviewer's |
| Production  | the stack's `prod` stage, deployed by a person with `vp run infra:apply <code>` from `main` | the app's hostname, or its workers.dev address | production resources                                                       | everyone                                      |

A Preview declares no Access application of its own: the CI token that deploys it cannot create one. Its `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN` bindings come from `PREVIEW_ACCESS_AUD` and `PREVIEW_ACCESS_TEAM_DOMAIN` in the environment of the run, and while they are empty the Worker refuses every request. People sign in as themselves through the Access application those values name. Agents use the `preview-verifier` Access service token (`PREVIEW_AGENT_CLIENT_ID`), and each app maps that token to a seeded preview user in its **preview environment only** (`APP_ENV=preview`; `@secretcity/app-worker` refuses the mapping anywhere else).

**Durable Objects in a Preview.** A Durable Object class a Worker declares in its own stack is created in that stage, so a Preview's classes and namespaces are its own. Check the Preview: its namespaces are named for the Preview's Worker (`<id>-pr-<n>`), not for production's. Take care only with a binding to another Worker's class, which points at that Worker's namespace in whatever stage it names.

## The pathway

```mermaid
flowchart LR
  b["branch + commits"] --> pr["pull request"]
  pr --> ci["CI: vp run ready"]
  pr --> pv["Preview: the pr-n stage of the stack"]
  pv --> av["agent verification on the Preview"]
  ci --> av
  av --> rv["independent review (a different model)"]
  rv --> ok{"pass?"}
  ok -- "yes: the agent merges" --> main["main"] --> card["release card to the person"]
  card --> prod["person runs vp run infra:apply <code>"]
  ok -- "no" --> b
  prod --> post["post-deploy check"]
```

1. **Branch.** One branch per change, named `<area>/<slug>`. Workstreams that must ship together use an integration branch (see [the PR queue](#the-pr-queue)).
2. **Pull request.** The agent opens it with the template below. CI runs `vp run ready` (no Cloudflare credentials; the kit's `ci.yml` only verifies). When the repository deploys Previews (`.github/workflows/pr-preview.yml`, set up once by a person: [`previews.md`](previews.md)), each is the `pr-<n>` stage of the stack in the separate preview account, its URL is posted on the pull request in one `## Preview` comment, and it is destroyed when the pull request closes.
3. **Agent verification** on the Preview (skill `verify-preview`). All of:
   - **CLI:** `vp run ready` green in CI; `baseline-check` 0 errors for touched apps; `vp run infra:plan` output attached when the change touches a stack (plan only).
   - **Preview smoke:** `PREVIEW_URL=<preview URL> vp run preview:verify --pages <paths>` (the root script runs the app's `preview-verify`, [`packages/preview-verify`](../packages/preview-verify/README.md)) checks health (the app's health route), the signed-in shell, each changed page and API route, no console errors, no failed requests, and the contrast audit.
   - **Visual inspection:** the same run captures light- and dark-mode screenshots of every changed page at 1280 and 390 px. The agent looks at them against [design-system.md](design-system.md) (one red per view, square, no shadows, tokens only, sentence case) and records what it checked.
   - The agent posts one **verification report** comment on the PR: Preview URLs, commands and results, pages and screenshots reviewed, anything it could not verify. A PR without a passing report is not ready for review.
4. **Independent review.** A reviewer of a different model from the builder (Sonnet 5.5 for Opus 5.5's work; an adversarial reviewer for identity, Access, secrets, infrastructure, CI or the harness) reviews the head commit and posts its verdict. The person is never asked to review, approve or merge, and is never shown code.
5. **Merge and promotion.** The agent squash-merges the reviewed pull request; a merge to `main` deploys nothing. When production should change, the agent gives the person one release card: the Preview, screenshots, the integration impact and the `vp run infra:plan` result in plain words, and the command `vp run infra:apply <code>`, which the person runs. A data migration gets its own separate card. Agents never deploy, and never apply Alchemy, migrations or secrets. Clearing a stale apply lock (`vp run infra:unlock -- <lock id>`) is a person's step too, after checking that nothing is applying.
6. **Post-deploy check.** The agent confirms the deploy finished (the address answers and `/api/health` signs in) and re-runs the smoke check against production read-only, and reports. Rollback is a pull request that reverts the change, merged to `main`, then `vp run infra:plan` and `vp run infra:apply <code>` by the person.

### PR template (summary section)

```
Before:
After:
What: (one line)
How:
Depends on #
## Apps touched (and their Preview URLs)
## Release and migration impact (none, or what the release card will carry)
## Verification report: link to the comment
```

## The PR queue

Several workstreams finish at once. One agent owns the queue for each repository, has each pull request reviewed by a different model and merges it, so the person sees one release card instead of a pile:

- **Collapse** related branches into one integration branch and one PR when they must ship together or touch the same app (for example, a kit release plus each app's alignment). Close the superseded PRs with a link to the integration PR.
- **Order** PRs so that dependencies merge first (account stacks before app stacks, the baseline sync before apps that need it). Mark the order in each PR title prefix (`[1/3]`).
- **Keep fresh**: rebase or merge `main` into queued branches after each merge, re-run CI and the Preview verification, and update the report.
- **One card**: one release card per production apply, with what changed in plain words, each Preview and screenshots; account steps only the person can do are bundled into the same message with every value inline. No review requests.
- The queue state is visible with `vp run pr:queue` (monorepo only, not in this kit: open PRs, checks, Previews, verification status, conflicts, suggested order).

## Rules

| Id     | Rule                                                                                                                                                                                                           |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BL-701 | The Worker is declared in `alchemy.run.ts` with `Cloudflare.Website.Vite` and its `Env` type is inferred from it; no `wrangler.jsonc`/`wrangler.toml`; no `wrangler` in `package.json` scripts or dependencies |
| BL-702 | `alchemy` and `@alchemy.run/cloudflare` come from the workspace catalog (`catalog:`), at the baseline's pin                                                                                                    |
| BL-703 | Scripts exist: `dev` (`alchemy dev`, started through `tooling/kit/dev.mjs`), `build`, `deploy` (`alchemy deploy`, operator), `preview:verify`                                                                  |
| BL-704 | Every physical name in a Preview stage (Worker, resources the stack declares, resources the Worker binds) carries the stage as a whole segment; no production resource id is shared; `APP_ENV=preview`         |
| BL-705 | `.alchemy/`, `.dev.vars`, `.env` are gitignored                                                                                                                                                                |
| BL-706 | Production declares exactly one Access resource, the kit's application, and a Preview declares none; a Preview that lacks its sign-in values fails closed                                                      |
| BL-707 | A Preview's Durable Object classes are declared in the stack and so are created for the stage; no binding in a Preview names the production Worker's namespace                                                 |
| BL-708 | Production binds no `APP_ENV=preview` and no `PREVIEW_*` value                                                                                                                                                 |
| BL-709 | No resource of the stack is named like the state store's Worker or its retained export bucket                                                                                                                  |
| BL-710 | No `.env*` file of the app sets `NODE_ENV`: Alchemy builds the Worker in production mode, and a file must not change a build's mode                                                                            |

## Using a secret manager

Optional. The default is an ignored `.env` file and a secret bound with `context.secret` in `infra/app.ts`, as in [first deploy](first-deploy.md#secrets-if-the-app-has-any). If you keep secret values in a manager such as Doppler instead, name its project in `service.yaml` `doppler: { project, config }` (names only, never a value), export the two Cloudflare variables and any secret the stack reads from it in the shell that runs the deploy, never as a command argument. Nothing in the kit needs a manager; the `doppler` key is read by the catalog validator and nothing else.
