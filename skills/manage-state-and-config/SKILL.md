---
name: manage-state-and-config
description: Handles where an app's state and configuration live, meaning the Alchemy state store and its R2 export before a deploy, stages, D1 migrations, secrets from `.env` to the Worker, and the Worker's configuration in the Alchemy stack, with no automatic commits. Use when preparing an infra plan or a deploy, changing configuration or secrets, or asking where something is kept. Not for adding a resource (use add-resource) and not for running a deploy (use deploy; a person runs it).
summary: State, stages, migrations, secrets
---

# Manage state and config

Where each kind of state lives, and who owns it, is in [`docs/delivery.md`](../../docs/delivery.md). This skill prepares changes to it; the person who runs `vp run infra:apply <code>` applies them.

## Procedure

1. **Worker configuration** lives in the Alchemy stack: names, bindings, vars, assets and observability in `alchemy.run.ts` (a kit file), and your own bindings in `infra/app.ts`. Change it there and run `vp run ready`; the Worker's `Env` type is inferred from the stack, so nothing is generated. It never holds a secret as plain text.
2. **Resources** are declared in `alchemy.run.ts` and `infra/app.ts`, stage `prod`. Run `vp run infra:plan` and show the person the whole plan with its plan code; they run `vp run infra:apply <code>` with exactly that code (add `--stack reference` to all three for the kit's public reference site, when your copy has one). Both commands run from a fresh clone of the repository the retained bucket recorded, at the tip of its `main`, and not from the person's checkout, so the code describes `main`. The code is a hash of the plan, commit, stage, account, stack and its folder, so a different plan or a moved `main` makes them refuse. `vp run infra:drift` is read-only and yours to run. The state of record is the shared `alchemy-state-store` Worker; Alchemy edits it, nobody edits it by hand. Read how it stands with `vp run state:check` (read-only; exit 0 current, 10 missing, 11 outdated, 20 cannot tell). A newer Alchemy makes the store `outdated` (v7 to v8 with beta.85): tell the person. **Creating or upgrading the store is a person's step**: they run `vp run state:bootstrap`, which shows what it will make and waits for a typed `yes`, and refuses to run with `CI` set. You never run it, and no plan or deploy does it for you: they carry `CI=true` and stop with the verdict. `vp run dev` never reads the store: it runs `alchemy dev` on a local stage with local state under `.alchemy/` and no credentials. Afterwards every other machine runs `alchemy state bootstrap --backend cloudflare` so its cached store URL is the live Worker.
3. **Before an apply**, `vp run infra:apply <code>` exports the state by itself to the account's retained export bucket (`<state store name>-exports`), which `vp run state:bootstrap` creates and no app stack declares, so a destroy cannot remove it. Never declare that bucket in `alchemy.run.ts`; a test fails if it appears there. To take a copy at any other time, the person runs `vp run state:export`. [`docs/state.md`](../../docs/state.md) says where state lives. Hand the deploy over with the `deploy` skill.
4. **Migrations.** Add numbered files below 9000 in `migrations/`. Alchemy's D1 resource applies them: to the local database under `vp run dev`, and remotely on a person's deploy. There is one migration applier and no separate local command. Applied files are never edited or renamed: Alchemy refuses a changed one (`RewrittenMigrationHistoryError`), and the kit pins the hashes of released baseline migrations ([`docs/delivery.md`](../../docs/delivery.md#applied-migrations-are-immutable)). Fix a schema with a new forward migration; a recorded hash that differs from a released file is an operator fix on the live database, not a file edit.
5. **Secrets** default to the ignored `.env` for local development. For production you bind it in `infra/app.ts` with `context.secret("NAME")`, a `Redacted` value read from the environment of the person who deploys (a real run with it unset stops and uploads nothing); that person exports the value in the shell that runs `vp run infra:apply <code>`, never from your session. You write the names and the instructions, never the values. A secret manager such as Doppler is an option, not the default: a person who uses one exports from it themselves. Secrets enter `alchemy.run.ts` only as `Redacted` values, never plain strings, because the state export holds whatever a resource was given.
6. **Previews** are the stack's `pr-<n>` stages: resources named for the stage, no Access application, and `ACCESS_AUD` and `ACCESS_TEAM_DOMAIN` taken from `PREVIEW_ACCESS_AUD` and `PREVIEW_ACCESS_TEAM_DOMAIN` (empty means the Worker refuses every request; [`docs/delivery.md`](../../docs/delivery.md#environments)).
7. **Stages.** The stack's production stage is `prod` (BL-601); the others are `pr-<n>` and the local stage. A live stack on another stage is left alone and reported; renaming a stage is a state migration.
8. **Commits.** Nothing commits, pushes or syncs on its own; turn off any auto-commit or auto-sync feature on the machine. You commit only when the person who briefed you asks.

## Done when

- The change is in the stack (`alchemy.run.ts`, `infra/app.ts`) or `migrations/`, and `vp run ready` passes.
- The handover has the plan output and the exact commands in order: `vp run state:bootstrap` if `vp run state:check` is not `current`, then `vp run infra:plan` output with its code, then `vp run infra:apply <code>` (which exports the state first). Both `infra:apply` and `infra:unlock` are the person's alone.
- No secret value, state file, `.alchemy/`, `.dev.vars` or `.env` is in the diff (`git check-ignore -v <path>` on any new folder).

## Never

- Never run `vp run infra:apply`, `vp run infra:unlock`, `vp run state:bootstrap`, `alchemy deploy`, remote migrations, or anything that sets a secret. `vp run state:check` is yours to run.
- Never put a secret in `alchemy.run.ts` or `infra/app.ts` as plain text, in vars, `VITE_*`, Git or a value in `alchemy.run.ts` that is not `Redacted`.
- Never edit the state store, a state file or an applied migration.
- Never enable an auto-commit or auto-sync feature.
