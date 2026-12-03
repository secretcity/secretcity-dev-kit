---
name: add-resource
description: Adds a D1 database or table, R2 bucket, KV namespace or Queue to an app by declaring it in the Alchemy stack, binding it in cloudflare.config.ts for production and the Preview mode, and writing the migration. Use when a feature needs storage or a queue. Not for deploying it (use deploy; a person runs that), not for Access applications (use new-app or new-service).
summary: Add a D1 table, R2, KV or Queue
---

# Add a resource

Each resource has one owner: Alchemy creates it, `cloudflare.config.ts` binds it, Workers Builds deploys the Worker ([`docs/architecture.md`](../../docs/architecture.md)). Rules: BL-201, BL-202, BL-601 to BL-603. This skill produces code and a plan; the person who runs `vp run deploy` applies it.

## Stay upgradable

The app keeps taking kit releases, so it changes only the files it owns (`kit-app.json` `paths`) and never edits a kit file. Two cases:

- **A new table in the app's existing D1 database** needs only a migration in `migrations/` (step 4) and code in the owned folders ([`docs/upgrades.md`](../../docs/upgrades.md)). Do steps 4 to 6 and skip steps 1 to 3. The binding and the database already exist.
- **A new R2 bucket, KV namespace, Queue or database** is declared in `alchemy.run.ts` and bound in `apps/web/cloudflare.config.ts`, and both are kit files. Read `docs/upgrades.md` first: if it lists an owned place for the app's own resources, use it. If it does not, that is a gap in the kit. Do not edit the kit files. Choose, in this order: **take it to the kit** (say which resource and propose the extension point); **ask the person**; or **detach, only with their express approval** in conversation and their agreement that the app becomes standalone with no further kit updates (no `copier update`, no kit migrations, no `align-app`): `vp run kit:detach -- --approved-by "<their name>" --reason "<one line>"`, then show them the decision record. Never detach on your own judgement or to make a check pass.

Run `vp run kit:upstream-check` before you hand over.

## Procedure

1. Declare it in `alchemy.run.ts` inside the stack, once for production and once for previews, with names built from `stackName` (`<stackName>-files-production`, `<stackName>-cache-preview`): `Cloudflare.R2.Bucket`, `Cloudflare.KV.Namespace` (takes `title`), `Cloudflare.Queues.Queue`, `Cloudflare.D1.Database` (takes `migrations: "./migrations"`). A Queue is shared and has one name. Add the ids or names to the stack's returned outputs.
2. Bind it in `apps/web/cloudflare.config.ts` under `worker.env` (`bindings.r2`, `bindings.kv`, `bindings.queue`, `bindings.d1`), once for production and once, with the preview resource, when `ctx.isPreview` is true (BL-704). Use a placeholder id (`00000000-0000-4000-8000-00000000000N`) until the person has deployed; baseline-check warns on placeholders (BL-603). Queue consumers and producers belong to production. Bind the Worker's own Durable Object classes with `ownDurableObject(ctx, "<worker name>", "<Class>")` from `@secretcity/app-worker/preview-bindings`, never `bindings.durableObject` (a Preview would use production's namespace; BL-707).
3. Add the binding to `apps/web/worker/types.ts`, then `vp run cf:types`, which regenerates the types in `.cloudflare/types` (gitignored).
4. For D1 schema, add `migrations/<number>_<what_it_does>.sql`:
   - App migrations count up from the app's own last number and stay below 9000.
   - `0001` to `0004` and `9003` onward are the baseline's: byte-identical copies, never edited (`vp run baseline:sync-migrations` restores them).
   - Applied files are never renamed or edited; a change is a new file. No two files share a number.
   - Every table carries the deployment key and every query filters by it, so previews do not see production rows.
5. Test the code that uses the resource against the in-memory SQLite helper (`packages/app-worker/src/sqlite-d1-test-database.ts`) for D1, or a fake binding for the others. Apply locally with `vp run infra:dev:migrate`.
6. Run `vp run infra:plan` and keep its output. It must list exactly the resources you added. Run `vp run kit:upstream-check`, then `vp run ready`.
7. For a new table, the person's deploy applies the migration (`vp run deploy`; see the `deploy` skill): hand them the migration file name and say so. For a new resource only: hand the person the plan output, then `vp run deploy` (it exports the state, then Alchemy applies migrations remotely; see the `deploy` skill), then the ids to paste into `cloudflare.config.ts` (both modes), then `vp run cf:types` and a push. Deliver the branch with `ship-change`.

## Done when

- `vp run ready` passes with `baseline-check` 0 errors and `kit:upstream-check`. For a new resource, that includes BL-201, BL-202 and BL-602.
- A new table: the migration is in `migrations/` below 9000, the tests use it, and no kit file changed.
- A new resource only: `vp run infra:plan` lists only the intended resources, production and the Preview mode are both bound, and the handover has the exact commands.

## Never

- Never run `vp run deploy`, `infra:deploy`, a remote `cf d1 migrations apply`, or an R2 upload.
- Never rename or rewrite an applied migration, or change an existing resource's name, binding or stack id; that is a planned migration.
- Never create a resource in the dashboard or with `cf` without declaring it in the stack.
- Never edit a kit file, widen `kit-app.json` `paths`, or detach to make a check pass.
- Never put an id from another account or a secret in `cloudflare.config.ts`.
