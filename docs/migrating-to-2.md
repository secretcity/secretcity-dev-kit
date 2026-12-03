# Taking 2.0 from a 1.x app

An app made from a 1.x kit takes 2.0 with `copier update`. The kit ships a migration that Copier runs for you: it prepares the app before the update and finishes after it. This page says what it does, what it refuses to do, and what is left for you. It changes nothing in the kit's own repository; it only runs inside an app that still has `apps/web/cloudflare.config.ts`.

## Run it

Start from a clean Git tree on a branch. Then:

```sh
copier update --trust --vcs-ref v2.0.0
vp install
vp run build
vp run create-app:sync-template
vp run ready
```

`--trust` is required: Copier refuses to run a template's migrations without it. `vp run build` writes the route tree again, and `vp run create-app:sync-template` brings the generated copy of the template app up to date; both are generated files that the update leaves for you to regenerate.

## What the migration does before the update

1. **Copies the demo pages your app imports.** 2.0 moved the pattern, guide, colour, Kumo and shell pages out of `apps/web` and into the kit's reference site. If one of your own files imports one of them (or a demo component such as `pattern-parts.tsx`, or the sample data in `lib/pattern-samples.ts`), the migration copies it, and what it imports in turn, to `apps/web/src/app/demo/`, a folder your app owns, and points your files at the copies. It does not delete the originals; the update removes the ones 2.0 no longer ships. If a copied file imports a package 2.0 no longer ships in `apps/web`, such as `echarts`, the migration says so, and you add it to `apps/web/package.json` after the update.
2. **Converts the bindings you added to `cloudflare.config.ts`.** In 2.0 the Alchemy stack declares the Worker, and your own resources and secrets go in `infra/app.ts`. The migration reads the config, tells the kit's own bindings from yours by comparing with the release you copied, and writes yours to `infra/app.ts` after the update (Copier puts the kit's empty file in place first, so the converted file waits at `docs/app/migration-2-0/infra-app.ts.txt`):

   | In `cloudflare.config.ts`                                     | In `infra/app.ts`                                                                   |
   | ------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
   | `NAME: bindings.secret()`                                     | `yield* context.secret("NAME")`, returned in `env`                                  |
   | `NAME: bindings.text("value")`                                | the string, returned in `env`                                                       |
   | `NAME: bindings.r2({ name })`, with or without a Preview name | `Cloudflare.R2.Bucket` named `name` in production and `context.name(...)` elsewhere |
   | `NAME: bindings.queue({ name })`                              | `Cloudflare.Queues.Queue`, named the same way                                       |

   Anything else stops the migration (see below). A secret is read from the environment of whoever runs the plan or deploy: export it under the same name. A value you set earlier with `cf workers secrets bulk` is not carried over, because Alchemy uploads the Worker with only the bindings the stack declares.

3. **Writes `kit-app.json`** with `upstream: tracked`, the same file `vp run kit:init` writes in 2.0, and `AGENTS.app.md` when it is missing. The app keeps taking kit releases; only the person can approve detaching ([`upgrades.md`](upgrades.md)).
4. **Puts back, as the release ships them,** the kit files that differ from it only by your app's id (`kit:init` wrote it) and the generated route tree and template copy, so the update merges them without a conflict. Nothing of yours is in them.
5. **Stages what it wrote** with `git add`, because Copier reads your changes from Git's index. It never commits, and it never touches `.env*` or `.dev.vars`.

It also writes `docs/app/migration-2-0.md`, a record of what it did for this app.

## What it refuses, and what you do

It stops before the update, changing nothing, and prints each problem with the file, the binding and what to write. Fix them, commit, and run the update again: the migration is safe to run as often as you like.

- **A kit file you edited that 2.0 moves.** These are `apps/web/worker/entry.ts` (a Worker route), `apps/web/worker/types.ts`, `apps/web/src/lib/navigation.ts`, `apps/web/src/style.css`, `apps/web/src/routes/index.tsx` and `alchemy.run.ts`. In 2.0 they are the kit's, and your change belongs in a place the kit gives you ([`upgrades.md`](upgrades.md)). Because the update creates the 2.0 destination file itself, do it in three steps: put your change in a new file of your own, put the kit file back as the release ships it, run the update, and then wire your new file into the destination (for a Worker route: list it in `appRoutes` in `apps/web/worker/app/routes.ts`).
- **A binding it cannot convert without guessing.** A KV namespace is bound by its id, and Alchemy declares one by its title, which the config does not hold. A second D1 database needs its migrations folder. A bucket with a jurisdiction, a Queue consumer, an AI or Durable Object binding, and a value that differs by stage are other cases. For each, the message names the file, the binding and what to write in `infra/app.ts`. If Alchemy 2.0.0-beta.85 cannot express a binding, the message says to stop and tell the kit's maintainers; the kit does not fork Alchemy.
- **A change to `cloudflare.config.ts` outside `env`,** such as the Worker's name, a trigger or the assets settings, or a change to a binding the kit makes itself. 2.0 has no extension point for them yet. Say what you changed so the kit can offer an option, or ask the person about detaching.
- **An `infra/app.ts` the migration did not write,** or a different file where it would write a demo copy.
- **A release that is not in the kit's clone,** so it cannot tell what you changed.

## What is left for you

- Move your own files out of the folders 2.0 gives to the kit. Pages in `apps/web/src/pages/`, helpers in `apps/web/src/lib/` and components in `apps/web/src/components/` are not listed as yours in `kit-app.json`, so `vp run kit:upstream-check` (part of `ready`) fails on them. Move each to `apps/web/src/app/` and fix its imports. The migration lists the files it sees and does not move them.
- Check `vp run infra:plan` before anyone applies. Your bucket or Queue already exists, so the plan must adopt it, not create a second one or destroy the old one. An app that was deployed with 1.x also reads [`state.md`](state.md#an-app-deployed-with-a-1x-kit) before its next apply. The migration never applies anything.
- Remove what you no longer need: the demo copies once you stop using them, and `docs/app/migration-2-0/` once `infra/app.ts` is right.
- If the update left conflict markers, the migration lists the files. Resolve them, then run the commands under "Run it".

## Rehearsal

The migration is tested on fixture apps in `tooling/kit/migrate/migrate.test.mjs`, and was rehearsed on a 1.2.0 app with its own page (importing a demo component), Worker route, D1 migration, R2 bucket and secret.
