---
name: manage-state-and-config
description: Handles where an app's state and configuration live, meaning the Alchemy state store and its R2 export before a deploy, stages, D1 migrations, secrets from `.env` to the Worker, and the Worker configuration in cloudflare.config.ts, with no automatic commits. Use when preparing an infra plan or a deploy, changing configuration or secrets, or asking where something is kept. Not for adding a resource (use add-resource) and not for running a deploy (use deploy; a person runs it).
---

# Manage state and config

Where each kind of state lives, and who owns it, is in [`docs/delivery.md`](../../docs/delivery.md). This skill prepares changes to it; the person who runs `vp run deploy` applies them.

## Procedure

1. **Worker configuration** lives in `apps/web/cloudflare.config.ts`: names, bindings, vars, assets, observability, and the Preview mode (`ctx.isPreview`). Change it there, run `vp run cf:types`, then `vp run ready`. It never holds a secret.
2. **Resources** are declared in `alchemy.run.ts`, stage `prod`. Run `vp run infra:plan` and keep the output. The state of record is the shared `alchemy-state-store` Worker; Alchemy edits it, nobody edits it by hand. Read how it stands with `vp run state:check` (read-only; exit 0 current, 10 missing, 11 outdated, 20 cannot tell). A newer Alchemy makes the store `outdated` (v7 to v8 with beta.85): tell the person. **Creating or upgrading the store is a person's step**: they run `vp run state:bootstrap`, which shows what it will make and waits for a typed `yes`, and refuses to run with `CI` set. You never run it, and no plan, deploy or dev command does it for you: they carry `CI=true` and stop with the verdict. Afterwards every other machine runs `alchemy state bootstrap --backend cloudflare` so its cached store URL is the live Worker.
3. **Before a deploy**, `vp run deploy` exports the state by itself to the account's retained export bucket (`<state store name>-exports`), which `vp run state:bootstrap` creates and no app stack declares, so a destroy cannot remove it. Never declare that bucket in `alchemy.run.ts`; a test fails if it appears there. To take a copy at any other time, the person runs `vp run state:export`. [`docs/state.md`](../../docs/state.md) says where state lives. Hand the deploy over with the `deploy` skill.
4. **Migrations.** Add numbered files below 9000 in `migrations/`. Alchemy applies them remotely; locally use `vp run infra:dev:migrate`. Applied files are never edited or renamed: Alchemy refuses a changed one (`RewrittenMigrationHistoryError`), and the kit pins the hashes of released baseline migrations ([`docs/delivery.md`](../../docs/delivery.md#applied-migrations-are-immutable)). Fix a schema with a new forward migration; a recorded hash that differs from a released file is an operator fix on the live database, not a file edit.
5. **Secrets** default to the ignored `.env` for local development and Worker secrets for production. The person sends a value with `cf workers secrets bulk --worker <name> --secrets @<file>` from a file they delete straight after, never from your session. You write the names into `apps/web/worker/types.ts` and the instructions, never the values. A secret manager such as Doppler is an option, not the default: a person who uses one exports from it themselves. Secrets enter `alchemy.run.ts` only as `Redacted` values, never plain strings, because the state export holds whatever a resource was given.
6. **Previews** use the Preview mode of the configuration and the preview resources. A Preview copies the Worker's build settings when it is created, so after a build path or watch path changes, existing Previews keep the old settings: list them for the person to re-point ([`docs/delivery.md`](../../docs/delivery.md#environments)). Shared Preview secrets are set in the Previews Base settings of the Worker in the dashboard (the `cf` beta has no command for them yet).
7. **Stages.** The stack's stage is `prod` (BL-601). A live stack on another stage is left alone and reported; renaming a stage is a state migration.
8. **Commits.** Nothing commits, pushes or syncs on its own; turn off any auto-commit or auto-sync feature on the machine. You commit only when the person who briefed you asks.

## Done when

- The change is in `cloudflare.config.ts`, the stack or `migrations/`, and `vp run ready` passes.
- The handover has the plan output and the exact commands in order: `vp run state:bootstrap` if `vp run state:check` is not `current`, then `vp run deploy` (which exports the state first), then any secrets command.
- No secret value, state file, `.alchemy/`, `.cloudflare/`, `.dev.vars` or `.env` is in the diff (`git check-ignore -v <path>` on any new folder).

## Never

- Never run `vp run deploy`, `infra:deploy`, `vp run state:bootstrap`, `cf deploy`, remote migrations, or a secrets command. `vp run state:check` is yours to run.
- Never put a secret in `cloudflare.config.ts`, vars, `VITE_*`, Git or a value in `alchemy.run.ts` that is not `Redacted`.
- Never edit the state store, a state file or an applied migration.
- Never enable an auto-commit or auto-sync feature.
