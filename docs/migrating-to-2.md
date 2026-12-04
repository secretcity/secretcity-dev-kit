# Taking 2.0 from a 1.x app

<!-- summary: What the 1.x migration does -->

An app made from a 1.x kit takes 2.0 with `copier update`. The kit ships a migration that Copier runs for you: it prepares the app before the update and finishes after it. An app that followed 1.x's `add-page` and `add-resource` skills needs no guessing: the migration moves what those skills told you to write, keeps a copy of anything it changes, and prints the few steps that stay yours. This page says what it does, what it refuses to do, and what is left for you. It changes nothing in the kit's own repository; it only runs inside an app that still has `apps/web/cloudflare.config.ts`.

## Run it

Start from a clean Git tree on a branch. Then, in order:

1. `copier update --trust --vcs-ref v2.0.0`. `--trust` is required: Copier refuses to run a template's migrations without it. The migration prints what it wrote and what it kept; read it, or read `docs/app/migration-2-0.md` afterwards.
2. `git rm -f <the files the notes list>`. The notes end with the exact command: it removes the originals of the page and library files the migration copied to folders your app owns (step 4 below). Skip it when the notes list none.
3. `vp install`
4. `vp run build`. It writes the route tree again.
5. `vp run create-app:sync-template`. It brings the generated copy of the template app up to date.
6. `vp run agents:generate`. It adds the migration's notes, `docs/app/migration-2-0.md`, to the list of docs in `AGENTS.md`; `ready` fails until you do.
7. `vp run ready`. It includes `kit:upstream-check`, which must pass.
8. Run the update again. With nothing to migrate it changes nothing and prints nothing from the migration.

The migration runs once. Its second step does its work only when its first step left a marker (`docs/app/migration-2-0/pending`) and removes the marker afterwards, so a later update never rewrites an `infra/app.ts` you have edited or emptied.

## What the migration does before the update

1. **Copies the demo files you import or edited.** 2.0 moved the pattern, guide, colour, Kumo and shell pages out of `apps/web` and into the kit's reference site. If one of your own files imports one of them (or a demo component such as `pattern-parts.tsx`, or the sample data in `lib/pattern-samples.ts`), the migration copies it, and what it imports in turn, to `apps/web/src/app/demo/`, a folder your app owns, and points your files at the copies. If you edited a demo file, such as the landing page, your edited version is copied there even when nothing imports it; the update would otherwise delete it. A release file you edited that 2.0 deletes and that is not a demo file is kept at `docs/app/migration-2-0/<name>.1x.txt`, with the command to put it back. The originals are not deleted here. If a copied file imports a package 2.0 no longer ships in `apps/web`, such as `echarts`, the migration says so, and you add it to `apps/web/package.json` after the update.
2. **Copies your own pages and libraries to folders you own.** Files that 1.x's `add-page` put in `apps/web/src/pages/` or `apps/web/src/lib/` (and any other of your TypeScript files in a folder 2.0 gives to the kit) are copied to `apps/web/src/app/<same path>`, or `apps/web/worker/app/<same path>` for the Worker. Every import is followed, in the copies and in your routes. The originals stay, because the migration never deletes your files; the notes list them with the exact `git rm -f`.
3. **Converts the bindings you added to `cloudflare.config.ts`.** In 2.0 the Alchemy stack declares the Worker, and your own resources and secrets go in `infra/app.ts`. The migration reads the config, tells the kit's own bindings from yours by comparing with the release you copied, and writes yours to `infra/app.ts` after the update (Copier puts the kit's empty file in place first, so the converted file waits at `docs/app/migration-2-0/infra-app.ts.txt`):

   | In `cloudflare.config.ts`                                     | In `infra/app.ts`                                                                          |
   | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
   | `NAME: bindings.secret()`                                     | `yield* context.secret("NAME")`, returned in `env`                                         |
   | `NAME: bindings.text("value")`                                | the string, returned in `env`                                                              |
   | `NAME: bindings.r2({ name })`, with or without a Preview name | `Cloudflare.R2.Bucket` under its 1.x stack id, named `name` in production, `retain` policy |
   | `NAME: bindings.queue({ name })`                              | `Cloudflare.Queues.Queue`, the same way                                                    |

   **Stack ids stay.** The migration reads your `alchemy.run.ts` and finds the declaration of each bucket or Queue by its `name`: a plain string, or a template made only of `${stackName}` and text (your service id is put in for `stackName`). It writes that production stack id (such as `UploadsProduction`) to `infra/app.ts`. The id is part of Alchemy's state: a new id for the same physical name would adopt the bucket and then delete the old id's resource as an orphan, which deletes the adopted bucket. So when a converted bucket or Queue has no declaration the migration can read, or more than one, it **refuses before the update** and names the binding, the resource name and what to do; it never guesses an id. It also refuses a declaration that sets anything besides `name` (`locationHint`, for example, which makes Alchemy replace a bucket): the message names the key and says how to carry the resource over by hand into `infra/app.ts`, keeping the stack id. It does not copy options. For a 1.x Preview twin the steps differ: it is declared only under `if (context.isProduction)`, with `.pipe(Alchemy.RemovalPolicy.retain())`, bound to nothing and never returned in `env`; for a production resource with a Preview twin, the message names the twin too. A Preview resource whose name appears in `alchemy.run.ts` in a form the migration cannot read is refused the same way.

   **The Preview resource stays too.** 1.x declared a Preview bucket or queue next to each production one (`UploadsPreview`). It is no longer bound to anything, but the first 2.0 apply would delete it as an orphan. So `infra/app.ts` declares it again in production, bound to nothing, with `Alchemy.RemovalPolicy.retain()` (the same choice the kit makes for `UsersPreview` in `alchemy.run.ts`). It stays until you remove it on purpose: delete that `if (context.isProduction)` block from `infra/app.ts`, run `vp run infra:plan` (it must show the stack forgetting the id and deleting nothing), and have a person empty and delete the bucket in the Cloudflare dashboard if it should go.

   If everything in your `alchemy.run.ts` that differs from the release is those declarations (and the lines that name them), the migration puts `alchemy.run.ts` back as the release ships it. Either way your file is saved at `docs/app/migration-2-0/alchemy.run.ts.1x.txt` first, and the release's is put back.

   Anything else stops the migration (see below). The names `CLOUDFLARE_*`, `ALCHEMY_*` and `BASELINE_CHECK_*` are refused as secrets: they are the deploy credential and the tooling's own variables, and must never be bound into the Worker.

4. **Moves what the 1.x skills told you to edit in kit files.** The migration keeps your text of each of these in `docs/app/migration-2-0/<name>.1x.txt` and puts the release's text back, so the update merges without a conflict and nothing you wrote is lost:
   - `apps/web/worker/types.ts`: lines of the form `readonly NAME?: Env["NAME"];` for the bindings it converted are dropped (2.0 types a binding from the stack). Any other change is kept in the `.1x.txt` file.
   - `apps/web/src/lib/navigation.ts`: your navigation groups, and items you added to a kit group, are written to `apps/web/src/app/migrated-navigation.ts` with their icon imports, and the update lists them in `appNavigation`. If the file is not in a shape it can read, the added lines go into that stub as a comment and the notes say where to move them.
   - `apps/web/worker/entry.ts`: your routes. Moving a route means rewriting it as a handler, so the migration writes a stub, `apps/web/worker/app/migrated-routes.ts`, with a worked example, the context a handler receives (`{ request, url, env, deploymentKey, user, tools }`) and your added lines as comments, and the update lists `migratedRoutes` in `appRoutes`. Move each route into a handler in that file, then run the Worker's tests.
   - `apps/web/src/style.css` and `apps/web/src/routes/index.tsx`: kept, with a note saying where each goes (`apps/web/src/app/app.css`, a component under `apps/web/src/app/`).
5. **Writes `kit-app.json`** with `upstream: tracked`, the same file `vp run kit:init` writes in 2.0, and `AGENTS.app.md` when it is missing. The app keeps taking kit releases; only the person can approve detaching ([`upgrades.md`](upgrades.md)). `kit.tag` is the release tag the update took. If you update to a commit that is not a tag, `kit.tag` names the release that commit leads to and the migration says so, with the commit.
6. **Puts back, as the release ships them,** the kit files that differ from it only by your app's id (`kit:init` wrote it) and the generated route tree and template copy, so the update merges them without a conflict. Nothing of yours is in them.
7. **Stages what it wrote** with `git add`, because Copier reads your changes from Git's index. It never commits, never writes through a symbolic link, and never touches `.env*` or `.dev.vars*`.

It also writes `docs/app/migration-2-0.md`, a record of what it did for this app. Its terminal output gives file names and line numbers, never the text of your code.

If you ever need a kit file as the release shipped it, clone the release the answers file names and copy the file: `git clone --depth 1 --branch <_commit from .copier-answers.yml> <_src_path from .copier-answers.yml> ../kit-release`, then `cp ../kit-release/<path> <path>`. This works for any source, GitHub or not.

## What it refuses, and what you do

It stops before the update, changing nothing, and prints each problem with the file, the binding and what to write. Fix them, commit, and run the update again.

- **A binding it cannot convert without guessing.** A KV namespace is bound by its id, and Alchemy declares one by its title, which the config does not hold. A second D1 database needs its migrations folder. A bucket with a jurisdiction, a Queue consumer, an AI or Durable Object binding, and a value that differs by stage are other cases. For each, the message names the file, the binding and what to write in `infra/app.ts`. If Alchemy 2.0.0-beta.85 cannot express a binding, the message says to stop and tell the kit's maintainers; the kit does not fork Alchemy.
- **A change to `cloudflare.config.ts` outside `env`,** such as the Worker's name, a trigger or the assets settings, or a change to a binding the kit makes itself. 2.0 has no extension point for them yet. Say what you changed so the kit can offer an option, or ask the person about detaching.
- **A secret named `CLOUDFLARE_*`, `ALCHEMY_*` or `BASELINE_CHECK_*`.** Bind it under another name.
- **An import of a demo file the migration cannot follow:** one with a query (`?raw`), or a root-absolute path (`/src/pages/x.tsx`). The message gives the file and line. Import a copy from `apps/web/src/app/` by a relative path.
- **An `infra/app.ts` the migration did not write,** a different file where it would write a copy, a saved copy that is not your current file, or a changed file that is not text.
- **A folder on the path of a write that is a symbolic link.**
- **A release that is not in the kit's clone,** so it cannot tell what you changed.

## If the update stopped part way

Copier asks its questions after the migration has already staged its files, so an update you interrupt (or that fails on a question) leaves the staged files, the saved copies and the stash `docs/app/migration-2-0/infra-app.ts.txt` behind. To go on:

1. Do not delete `docs/app/migration-2-0/`: it holds the stack ids.
2. Commit what is there (`git add -A` then `git commit`), so the working tree is clean.
3. Run the update again (`copier update --trust --vcs-ref <release tag>`). The migration finds its stash, reuses it, and keeps every stack id in it. It never overwrites a stash with different ids: if what it reads now disagrees with the stash it stops and says which to trust.
4. If it stops on that disagreement and the stash is right, restore `alchemy.run.ts` from `docs/app/migration-2-0/alchemy.run.ts.1x.txt`, delete the folder `docs/app/migration-2-0/` only if your files are the right ones, and run the update again.
5. Check the notes in `docs/app/migration-2-0.md` (they are rewritten on every run) and then follow "What is left for you".

## What is left for you

Moving the Worker from Workers Builds to Alchemy is a person's job, in this order, and the migration never does any of it:

1. **Before the update's pull request is merged, disconnect Workers Builds.** In the Cloudflare dashboard, open Workers & Pages, then the app's Worker, then Settings and Builds, and disconnect the Git repository. 2.0 no longer deploys with `cf deploy`, so a push to `main` would start a build that fails, or one that uploads the old shape of the Worker over the stack's.
2. **Make the secret values available.** `vp run infra:apply <code>` uploads the Worker with only the bindings the stack declares, so a value you set earlier with `cf workers secrets bulk` is not carried over. List the secret names the Worker has now (the dashboard's Settings, Variables and Secrets shows names, never values) and check each one is either a `context.secret("NAME")` the migration wrote or one you add to `infra/app.ts` and return in `env`. A name set by hand that `cloudflare.config.ts` never listed is dropped at the first deploy. In the shell that runs the plan and the deploy, type each value without echo, under the same name, for instance `read --silent --export --global PAYMENT_API_KEY` in fish. A plan with a name unset stops and names it; nothing is uploaded.
3. **Make the state store and copy the old exports,** if the account has none: [`state.md`](state.md#an-app-deployed-with-a-1x-kit) has the commands. The old `<id>-infra-state` bucket leaves the stack and the first 2.0 apply stops on it until it is empty.
4. **Adopt the 1.x Worker.** A Worker that `cf deploy` or Workers Builds uploaded is not Alchemy's, so the first 2.0 plan stops unless `service.yaml` says to adopt it. Add the field `alchemy.adoptWorker` to `service.yaml` (the kit release that checks it is not in every tree yet), with the value exactly your service id, run `vp run infra:plan` first and read its ADOPTS line (it must name your Worker and nothing else; check the Worker in the dashboard if it does not), apply only then, and remove the field by pull request after the first apply. The migration does not write it, because the catalog validator in this tree does not know the field and would refuse it; its notes repeat this step with your id.

   ```yaml
   alchemy:
     adoptWorker: <your service id>
   ```

5. **Run `vp run infra:plan` and read it.** Your buckets and Queues must show as unchanged or adopted under their old stack ids, your Preview resources as kept, and nothing may be deleted except the old `<id>-infra-state` bucket. If a bucket or Queue is created a second time, or any of yours is listed for deletion, stop and do not apply.
6. **A person runs `vp run infra:apply <code>`, with the code `infra:plan` printed, and types the stage name.** The first apply takes the Worker over: it uploads the 2.0 Worker under the name Workers Builds used and creates the Access application. The Worker fails closed, so until the Access audience is bound the address may answer 503; it never answers open. Check the address after the apply.

The migration also leaves these for you:

- The originals of the files it copied (a `git rm -f` line for each is in the notes, with every path in single quotes for fish), so `vp run kit:upstream-check` passes. Files that are not TypeScript are listed, not copied: move each to `apps/web/src/app/`.
- Your routes: move each one into a handler of `migratedRoutes`.
- If the update left conflict markers, the migration lists the files. Resolve them, then run the steps under "Run it". `package.json` conflicts on its `name` and `version` lines because every release changes the kit's own: keep your two lines (the ones above `=======`) and delete the markers and the kit's two.
- Remove what you no longer need: the demo copies once you stop using them, and `docs/app/migration-2-0/` (the saved `.1x.txt` files and the stash) once `infra/app.ts` is right.

## Rehearsal

The migration is tested on fixture apps in `tooling/kit/migrate/migrate.test.mjs`, and was rehearsed on a 1.2.0 app made from the GitHub address of the kit, then given, as 1.2's `add-page` and `add-resource` say, a page with a navigation entry and an API route, an R2 bucket (production and Preview declarations in `alchemy.run.ts`, its binding and its type), a secret, a D1 migration and an edited landing page. The update to this release, the steps above, `vp run --no-cache ready` and `vp run kit:upstream-check` passed, and a second update changed nothing.
