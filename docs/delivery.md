# Delivery: state, config, previews and promotion

Part of the [baseline](baseline.md) (rules `BL-7xx`). One pathway for every app and service on one Cloudflare account: a change is built, previewed, verified by an agent and by a person on its Preview, and promoted to production only when a person approves its pull request. Nothing reaches production any other way.

## Tools

| Job                                                                               | Tool                                                                                                                                                                                                                                                                                       | Never                                                                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| Develop, build, deploy, preview a Worker                                          | `cf` (`cf dev`, `cf build`, `cf deploy`, `cf previews deploy`), pinned in the workspace catalog. It is a dependency of `apps/web`, so `pnpm exec cf` runs only from that folder (`cd apps/web && pnpm exec cf build`); the root `vp run dev`, `build` and `deploy` scripts do that for you | Wrangler. It is deprecated here; `wrangler.jsonc` is replaced by `cloudflare.config.ts` (`cf migrate`) |
| Supporting resources (D1, R2, KV, Queues, Access apps, zones, Pipelines, Logpush) | Alchemy stack beside the app, stage `prod` ([baseline §6](baseline.md#6-configuration-alchemy))                                                                                                                                                                                            | Creating a resource by CLI or dashboard "to adopt later"                                               |
| D1 schema                                                                         | numbered files in `migrations/`, applied by the app's Alchemy stack (production) and by `cf d1 migrations apply` for previews and local                                                                                                                                                    | Editing or renaming an applied migration ([immutable](#applied-migrations-are-immutable))              |
| Secrets                                                                           | The ignored `.env` file, a person pushes them with `cf workers secrets bulk` ([Secrets](#secrets))                                                                                                                                                                                         | Secrets in `cloudflare.config.ts`, vars, `VITE_*`, Git, or Alchemy inputs that are not `Redacted`      |
| Account reads (logs, metrics, state)                                              | `cf` read commands; logs through `cf observability telemetry query`                                                                                                                                                                                                                        | Live log streaming tools that need Wrangler                                                            |
| Workers Builds triggers                                                           | the dashboard, for a standalone app ([first deploy](first-deploy.md#optional-workers-builds-and-previews)); a monorepo may keep them in its own trigger declaration                                                                                                                        | Editing triggers in the dashboard                                                                      |

Commits come only from people and the agents working for them, through a pull request. No tool commits, pushes or syncs on its own: turn off any auto-commit or auto-sync feature on every machine and repository.

## State

| State                           | Lives in                                                                                                                                                                                                                                                 | Owner                                                        |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Alchemy state                   | of record: the `alchemy-state-store` Worker in your own account (one per account; Durable Object storage, values AES-encrypted); backup: `vp run deploy` exports the stack's state to the app's private R2 bucket before every apply ([state](state.md)) | Alchemy; never edited by hand                                |
| D1 migration history            | each database's `d1_migrations` table (Alchemy and `cf d1 migrations apply` share it)                                                                                                                                                                    | migration files in Git                                       |
| Worker versions and deployments | Cloudflare (versions, deployments, Previews)                                                                                                                                                                                                             | Workers Builds                                               |
| Secrets                         | the ignored `.env` file, or your secret manager                                                                                                                                                                                                          | the operator                                                 |
| Local dev state                 | `.cloudflare/`, `.alchemy/`, `.dev.vars`, `.env`                                                                                                                                                                                                         | never committed (`git check-ignore` before the first commit) |

### Applied migrations are immutable

A migration file that has been applied is recorded by name and by content hash in the database's migration table (Alchemy's `__alchemy_migrations` and `d1_migrations`). Alchemy refuses to deploy over a changed applied file (`RewrittenMigrationHistoryError`), even for a comment, and `cf d1 migrations apply` tracks files by name. So:

- Change a schema with a new forward migration (`9004_…` for the next baseline migration, the next free number below 9000 for an app's own). Never edit or renumber an applied file.
- The kit pins the SHA-256 of every baseline migration a release shipped (`packages/app-worker/src/released-migrations.test.ts`); a release that touches one fails that test. Add a new file's hash when it ships.
- If an app applied an older copy of a baseline file (one word different), the fix is operator work on the live database: set the recorded hash to the released file's hash, then deploy. Nothing in the schema changes.

### State store upgrades

The shared `alchemy-state-store` Worker is upgraded by the first stack run on a newer Alchemy (v7 to v8 with 2.0.0-beta.85). Take the R2 export first (by hand in a standalone app; the monorepo's apply script does it), and afterwards run `alchemy state bootstrap --backend cloudflare` on every machine so the profile's cached store URL points at the live Worker.

## Environments

| Lane        | Built from                                                                       | URL                                                                                                                                    | Data                                                                                                                                                    | Who uses it                                        |
| ----------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Local       | the working tree, `cf dev`                                                       | `localhost`                                                                                                                            | local D1/KV/R2 simulation                                                                                                                               | the agent while building                           |
| **Preview** | every branch with an open pull request, by Workers Builds (`cf previews deploy`) | stable `<branch>-<worker>.<subdomain>.workers.dev` (your workers.dev subdomain) plus an immutable per-deployment URL, posted on the PR | the app's **preview** resources (isolated per Preview where the binding supports it, otherwise the shared `*-preview` resources), never production data | the agent's verification, then the person's review |
| Production  | `main`, by Workers Builds (`cf deploy`)                                          | the app's hostname                                                                                                                     | production resources                                                                                                                                    | everyone                                           |

Previews sit behind the account's all-Workers Access application. People sign in as themselves. Agents use the `preview-verifier` Access service token, and each app maps that token to a seeded preview user in its **preview environment only** (`APP_ENV=preview`; `@secretcity/app-worker` refuses the mapping anywhere else).

**Durable Objects in a Preview.** `bindings.durableObject({ worker, exportName })` always sets `script_name`, and Cloudflare resolves a `script_name` binding to the production namespace, so a Preview that binds its own Worker's class that way reads and writes production Durable Objects through production's code. Cloudflare isolates a Preview's Durable Objects only for a same-Worker binding without `script_name`. Bind your own classes with `ownDurableObject(ctx, "<this Worker's name>", "<ClassName>")` from `@secretcity/app-worker/preview-bindings`: it returns the raw `{ type: "unsafe:durable_object_namespace", class_name }` binding in a Preview and `bindings.durableObject` in production (BL-707). A binding to another Worker's class keeps `bindings.durableObject`. Check the Preview: its namespaces are named `<worker>_<branch>_<Class>`, not `<worker>_<Class>`.

**Existing Previews keep their own build settings.** Workers Builds copies a Worker's Preview settings (build and deploy commands, root directory, watch paths) into each Preview when it is created. Changing the Worker's configuration (`builds:apply` in the monorepo, or the dashboard) does not rewrite a Preview that already exists, so after a build path or watch path changes (a folder rename, a new workspace dependency) re-point every open Preview, or it keeps building the old path. Read the Worker's `previews_base_config` and write it to each Preview's settings with the Workers Builds API (`PATCH /accounts/<account>/builds/workers/<script tag>/previews/<preview id>` with `{ "settings": { build_command, deploy_command, root_directory, path_includes, path_excludes } }`). Check the Preview's settings read back.

## The pathway

```mermaid
flowchart LR
  b["branch + commits"] --> pr["pull request"]
  pr --> ci["CI: vp run ready"]
  pr --> wb["Workers Builds: Preview per app touched"]
  wb --> av["agent verification on the Preview"]
  ci --> av
  av --> rq["review request to the person"]
  rq --> ok{"approved?"}
  ok -- "yes: person merges" --> main["main"] --> prod["Workers Builds: production deploy"]
  ok -- "no" --> b
  prod --> post["post-deploy check"]
```

1. **Branch.** One branch per change, named `<area>/<slug>`.
2. **Pull request.** The agent opens it with the template below. CI runs `vp run ready` (no Cloudflare credentials). Workers Builds builds a Preview for every app whose watch paths the change touches and posts the URLs.
3. **Agent verification** on the Preview (skill `verify-preview`). All of:
   - **CLI:** `vp run ready` green in CI; `baseline-check` 0 errors for touched apps; `vp run infra:plan` output attached when the change touches a stack (plan only).
   - **Preview smoke:** `PREVIEW_URL=<preview URL> vp run preview:verify --pages <paths>` (the root script runs the app's `preview-verify`, [`packages/preview-verify`](../packages/preview-verify/README.md)) checks health (the app's health route), the signed-in shell, each changed page and API route, no console errors, no failed requests, and the contrast audit.
   - **Visual inspection:** the same run captures light- and dark-mode screenshots of every changed page at 1280 and 390 px: a desktop width, and a phone width that sits under the 640 and 768 px layout rules, so the narrow layout is looked at too. The agent looks at them against [design-system.md](design-system.md) (one red per view, square, no shadows, tokens only, sentence case) and records what it checked.
   - The agent posts one **verification report** comment on the PR: Preview URLs, commands and results, pages and screenshots reviewed, anything it could not verify. A PR without a passing report is not ready for review.
4. **Review request.** Only then does the agent ask the person to review, linking the PR and the Preview. The person checks the Preview themselves.
5. **Promotion.** The person approves and merges to `main`. Workers Builds deploys production. Agents never merge to `main`, never deploy, and never apply Alchemy, migrations or secrets; those are operator actions with prepared commands.
6. **Post-deploy check.** The agent confirms the production build succeeded (`cf builds list`) and re-runs the smoke check against production read-only, and reports. Rollback is redeploying the previous version (`cf` versions/deployments), an operator action.

### PR template (summary section)

```
Goal:
Depends on #
## What and why
## Apps touched (and their Preview URLs)
## Operator steps after merge (exact commands), if any
## Verification report: link to the comment
```

## Rules

| Id     | Rule                                                                                                                                                                                                                                   |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| BL-701 | The Worker is configured by `cloudflare.config.ts`; no `wrangler.jsonc`/`wrangler.toml`; no `wrangler` in `package.json` scripts or dependencies                                                                                       |
| BL-702 | `cf` comes from the workspace catalog (`catalog:`), at the baseline's pin                                                                                                                                                              |
| BL-703 | Scripts exist: `dev` (`cf dev`), `build` (`cf build`), `deploy` (`cf deploy`, operator), `preview:deploy` (`cf previews deploy`), `preview:verify`                                                                                     |
| BL-704 | The preview environment uses only preview resources (no production database, bucket or namespace ids under the preview mode) and sets `APP_ENV=preview`                                                                                |
| BL-705 | `.cloudflare/`, `.alchemy/`, `.dev.vars`, `.env` are gitignored                                                                                                                                                                        |
| BL-706 | The app declares its Workers Builds trigger (watch paths, `cf build`/`cf deploy`/`cf previews deploy` commands) in the repo's trigger declaration                                                                                      |
| BL-707 | A Preview binds its own Durable Object namespaces: a same-Worker class uses `ownDurableObject`, never `bindings.durableObject` with the Worker's own name. Error for apps that claim baseline 0.5.0 or newer, warning for older claims |

## Secrets

The default is an ignored `.env` file for the two Cloudflare variables and Worker secrets for app values. A person pushes a secret; an agent never sees or writes a value ([first deploy](first-deploy.md#secrets-if-the-app-has-any) has the steps).

```sh
cf workers secrets bulk --worker <worker name> --file <secrets.json> --dry-run
```

- `--file` sends a JSON file as the request body: an object of secret names to values. Names left out are unchanged and `null` deletes one. Run `--dry-run` first to check the value shape. Keep the file out of Git (the ignored `.cloudflare/` folder is a good place) and delete it straight after.
- Never use `--body`: it puts the values on the command line. The command has no standard-input form.
- A secret manager such as Doppler is optional. Name its project in `service.yaml` `doppler: { project, config }` (names only, never a value), export the two Cloudflare variables from it in the shell that runs the deploy, and write the values to the short-lived file as above. The catalog validator reads the `doppler` key and nothing else does.
