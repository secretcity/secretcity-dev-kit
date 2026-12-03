# State

<!-- summary: Where Alchemy keeps state, and backups -->

Alchemy is the tool that creates the app's supporting resources (the D1 databases and the Access application). It remembers what it created in a **state store**, so the next run knows what to change. This page says where that state lives, how it is backed up, how to check it and how to look at it.

Two things are made once per account, by a person, with one command: the state store, and a **retained bucket** in R2 that holds dated exports of the state. `vp run state:check` reads the account and says where they stand; `vp run state:bootstrap` creates or upgrades them. No other command does.

## Check and bootstrap

```sh
vp run state:check       # read-only: missing, current or outdated
vp run state:bootstrap   # a person's step: creates or upgrades, after a typed yes
```

The terminal check in `state:bootstrap`, `vp run infra:apply <code>` and `vp run infra:unlock` is a guard against unattended runs, not proof that a person is present: a pseudo-terminal such as `script` passes it. What keeps it a person's step is the typed `yes` (or, for an apply, the typed stage name), which an agent is told never to supply, and review.

**`vp run state:check`** makes read requests to the Cloudflare API and nothing else. It never creates, upgrades or writes, and it never starts Alchemy. It prints the store's verdict on the first line and the bucket's presence on the second:

```text
state-store: current (alchemy-state-store: version 8)
export-bucket: present (alchemy-state-store-exports)
```

| Exit code | Means                                                                                                                                                   | What to do                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 0         | `current`: the store runs the version this kit's Alchemy expects, and the export bucket is present.                                                     | Nothing.                                                                   |
| 10        | `missing`: no Worker named like the store in this account.                                                                                              | A person runs `vp run state:bootstrap`.                                    |
| 11        | `outdated`: the store is older than this kit's Alchemy, its custom domain is not attached, or the store is current but the export bucket is missing.    | A person runs `vp run state:bootstrap`.                                    |
| 20        | Cannot tell: no credentials, a refused read (401 or 403), a failed request, a store newer than this Alchemy, or a Worker that records no store version. | Fix what the first line says. Nothing is assumed missing, so none is made. |
| 2         | Wrong usage (it takes no arguments).                                                                                                                    |                                                                            |

The check also reads the export bucket's public-access settings (its r2.dev address and its custom domains). A bucket that is reachable from the internet, or whose settings cannot be read, exits 20, and a public one prints a `STOP:` line: it holds decrypted state, so turn public access off in the dashboard before any export. A refused read is never reported as `missing`: Alchemy itself treats a store it cannot see as one to create, and creating over a live store replaces its access token and encryption key. The check reads the store Worker's settings (`GET /accounts/<id>/workers/scripts/<name>/settings`) and compares the `ALCHEMY_STATE_STORE_VERSION` value Alchemy records there with the `STATE_STORE_VERSION` constant in the installed Alchemy source.

With `alchemy.stateStore.backend: local` there is no store to create; the check reports the store as `current` and reads only the bucket.

**`vp run state:bootstrap`** reads the account first (the same check), prints exactly what it will create or upgrade, and waits for you to type `yes`. There is no flag that answers for you. It refuses to run when the `CI` variable is set to anything, and when there is no terminal. Run it yourself, once per account:

```sh
vp run state:bootstrap
```

It then does the steps it printed: the store through `alchemy state bootstrap` (a small Worker, a Durable Object and two values in Secrets Store), and the export bucket through the Cloudflare API. It reads the account again and prints `DONE` only if the store and the bucket now read as current. Running it twice is safe: with everything in place it says so and changes nothing. The token needs Workers Scripts: Edit, Account Secrets Store: Edit and Workers R2 Storage: Edit (the lists are in [first deploy](first-deploy.md)).

## The state store

Alchemy 2.0 keeps state in a small Worker it deploys into your account, named `alchemy-state-store`, with a Durable Object for storage and two values in Secrets Store: an access token and an encryption key. Values in the store are encrypted with that key. There is one store per account, shared by every Alchemy stack in it.

- **Created once, on purpose.** Only `vp run state:bootstrap` creates or upgrades it. `vp run infra:plan`, `vp run infra:apply <code>`, `vp run infra:drift`, `vp run state:export` and `vp run state:check` stop, and say so, when the store is missing or outdated. See [Why a plan cannot create the store](#why-a-plan-cannot-create-the-store).
- **Cached per machine.** Alchemy caches the store's address and token under `~/.alchemy/`. A second machine, or a CI job, has no cache: the first `vp run infra:plan` there adopts the existing store with the same API token. Nothing needs copying.
- **Why not R2.** Alchemy 2.0.0-beta.85 has a generic bucket-backed store (written for S3 and Cloud Storage) but no R2 backend, so the kit uses Alchemy's Cloudflare store and exports to R2 instead. Checked against the source on 28 Nov 2026.
- **An app's own store.** When the shared store cannot be reached, set `alchemy.stateStore` in `service.yaml`: `workerName` names a store Worker for this app alone and `domain` is a hostname in one of the account's zones to serve it on. `alchemy.run.ts`, the check and the bootstrap all read it. This only works when that hostname answers without an Access sign-in: Alchemy (2.0.0-beta.85 to beta.87) checks a new store's `/version` with no Access credentials and gives up after two minutes.
- **State on this machine (not for production through the kit).** `alchemy.stateStore.backend: local` makes Alchemy keep the state in the ignored `.alchemy/state/` folder at the repository root, and no store Worker is used or created. The state is plain JSON, not encrypted, and exists only on the machine that deploys: do not delete `.alchemy/`, and deploy from one machine. **A stack that keeps local state cannot be applied to production through the kit.** The guarded `vp run infra:plan`, `infra:apply` and `infra:drift` refuse this backend: they run in a temporary clone that is deleted afterwards, and the kit does not build a way to point Alchemy 2.0.0-beta.85's local state at another folder (the library resolves `.alchemy` against the current directory and its public entry point takes no option for it). They name the shared store instead. Local state is for `vp run dev` only. A Preview stage (`pr-<n>`) runs on a CI runner that throws local state away, so the stack refuses a Preview when `backend` is `local`. An export taken from local state is the copy to restore from on another machine (put the export's records back under `.alchemy/state/<id>/prod/`). `vp exec alchemy state move` moves the stages into a store later.
- **Access.** The store authenticates with its own token. If you ever put an Access application over every Worker in the account, exempt `alchemy-state-store`, or Alchemy loses its state. The kit's own Access application covers only this app's production Worker.

### Why a plan cannot create the store

Alchemy's `Cloudflare.state()` creates a missing store, and upgrades an outdated one, as a side effect of any command that loads the stack, a plan included. The kit relies on three facts from Alchemy 2.0.0-beta.85's source (paths under `node_modules/`):

- **`CI=true` makes Alchemy refuse.** `alchemy/src/State/Provisioning.ts` documents the policy at lines 9 to 12 ("create on first use and upgrade on `--yes` or confirmation. In CI, only `--yes` does either"), reads the flag at line 14, refuses a missing store at line 57 (`deployMissing`) and an outdated one at line 74 (`upgradeOutdated`). The Cloudflare store reads the same flag at `@alchemy.run/cloudflare/src/StateStore/State.ts` lines 53 and 83. Without `CI`, the same commands create the store, or ask to upgrade it.
- **`--yes` and `alchemy dev` override it.** `alchemy deploy --yes` passes `updateStateStore: true` (`alchemy/src/Cli/commands/deploy.ts:161`), `alchemy dev` always does (`alchemy/src/Cli/exec.ts:78`) and so does `alchemy state bootstrap` (`alchemy/src/Alchemist/State.ts:190`). `CI=true` does not stop any of the three.
- **A read that fails to see the store counts as "missing".** `State.ts` (cloudflare) lines 690 to 698 says so in its own comment, which is why the check treats a refused read as "cannot tell".

So the kit starts every Alchemy process through one function, `alchemyInvocation` in `tooling/kit/state-store.mjs`. `plan` and `state read` carry `CI=true` and no `--yes`. `deploy` and `apply` (which need `--yes`) carry `CI=true` too, and refuse to start without a token that a check in the same process just issued (bound to the account, the store and the stage, good for ten minutes). `dev` is refused outright: `vp run dev` builds its own command (`localDevInvocation` in `tooling/kit/local-dev.mjs`), with no credentials and local state. Every `ALCHEMY_*` variable except `ALCHEMY_TELEMETRY_DISABLED`, `ALCHEMY_NO_TUI` and `ALCHEMY_PLAIN` is removed from the child of every kind, so `ALCHEMY_DEV` or `ALCHEMY_PROFILE` in a shell cannot move a plan or deploy to another mode, profile or store. Only the `bootstrap` kind creates, it refuses when `CI` is set, and only `vp run state:bootstrap` uses it. Tests hold each of these (`tooling/kit/state-store.test.mjs`).

## Exports to R2

Every `vp run infra:apply <code>` first writes the stack's whole state, as one JSON document, to the account's retained export bucket, at `state/<stack>/prod/<UTC time>_<code>_<commit>.json`, with a key that must not exist yet and a check that what was stored is what was written. If the export fails, the apply stops before changing anything. The first apply has nothing to export, but the bucket must exist: the apply stops and names `vp run state:bootstrap` if it does not.

- **One bucket per store, outside every app stack.** It is named after the state store's Worker: `<workerName>-exports`, with any `_` written as `-`. The default store gives `alchemy-state-store-exports`; an app's own store `acme-state` gives `acme-state-exports`. Many stacks share it, each under its own `state/<id>/` prefix.
- **Retained.** `vp run state:bootstrap` creates the bucket directly through the Cloudflare API, and `alchemy.run.ts` does not declare it. Alchemy destroys only what a stack's state records, so `alchemy destroy` on an app cannot remove the backups. A test runs the stack's program with recorders for its Cloudflare resources and fails if the bucket (or any R2 bucket) appears among them (`tooling/kit/state-exports-not-in-stack.test.mjs`). It reads the stack as declared, not Alchemy's own plan or destroy graph; that is a sound stand-in because a destroy removes only what the state records and the state records only what the stack declares, but it would not see a bucket that a stack later takes over with `--adopt`. R2 also refuses to delete a bucket that still holds objects.
- Take an export by hand with `vp run state:export`.
- The export is the state as the store holds it, decrypted. Treat the bucket as sensitive: keep it private, with no public access and no custom domain. The kit's stack holds no secret values today; never pass a secret to a resource in `alchemy.run.ts` as plain text.
- To read an export: dashboard → R2 → the bucket, or the `cf` command line, if you use it (`cf r2 objects get <key> --bucket-name <bucket>`).

### An app deployed with a 1.x kit

**The databases are kept, under their 1.x ids.** Alchemy tracks each resource by its logical id. A 1.x app's production state holds `UsersProduction` (the production database, `<id>-users-production`) and `UsersPreview` (a shared Preview database, `<id>-users-preview`). A new id for the same physical name would adopt the existing database by name, and the old id would then be deleted as an orphan, which deletes the database. So 2.0 declares `UsersProduction` with the same name in production, and the first 2.0 plan shows no change for it. It also keeps declaring `UsersPreview` in production, bound to nothing, so that apply does not delete it either. Both carry `RemovalPolicy.retain()`: the policy is written to their state rows by that apply, and from then on removing a declaration forgets the row and never calls the delete. Expect the first 2.0 apply to print "removal policy destroy → retain" for both: that is this change being written to the rows, not a deletion. A later release may stop declaring `UsersPreview` only after the app has applied 2.0 once, because `retain` protects a row only from that apply on (a 1.x row records the policy `destroy`, so removing the declaration first would delete the database). Production keeps an unused, retained `<id>-users-preview` only so 1.x apps keep their data; it takes one database slot, and each Preview has its own database. Previews (`pr-<n>`) and local runs use their own id, `Users`. A test holds this against 1.2.0's own stack file (`tooling/kit/upgrade-keeps-ids.test.mjs`).

**The Worker is adopted by a choice you commit.** 1.x uploaded the Worker with `cf deploy`, so it carries no Alchemy tags, and Alchemy reads a Worker like that as someone else's: the first 2.0 `vp run infra:plan` stops with `OwnedBySomeoneElse`. The kit never adopts by default and never turns on Alchemy's global `--adopt`, which would reach every resource that can be unowned. Instead one field, committed and reviewed, names the one Worker that may be taken over. Do this, once per app:

1. Add `alchemy.adoptWorker: <id>` to `service.yaml`, with `<id>` the service id exactly (the value is the production Worker's name; any other value is refused when the stack loads). Open a pull request and merge it.
2. Run `vp run infra:plan`. Read the `ADOPTS Worker <id>` line at the top and the `~ adopt` row under it: it is the plan taking over the existing Worker and rewriting its settings and code to what this repository declares. If that line is missing and the plan stopped with `OwnedBySomeoneElse`, the field is not on the commit the plan ran from (it plans `main`, not your branch).
3. Run `vp run infra:apply <code>` with the code the plan printed. The apply takes the same choice from the same commit. It writes Alchemy's tags onto the Worker, so from then on Alchemy owns it and needs no field.
4. Remove `alchemy.adoptWorker` by pull request. While it stays, every production plan lets the Web Worker's registration adopt an existing Worker named `<id>`, so a later Worker of that name made by someone else could be taken over (the plan would show `ADOPTS` again, and the guard would let it through). It is a standing permission, so remove it once the first apply is done; `infra:plan` prints a note to remove it when nothing needs adopting.

What the guard holds, and what it does not. The stack lets only the Worker's own registration adopt; every other declaration (both databases, the Access application, and the effect `infra/app.ts` returns) is pinned to never adopt. One gap: a resource that `infra/app.ts` puts into `env` without first declaring it with `yield*` is registered later and inherits the Worker's adopt setting, so declare resources with `yield*` before they go into `env`; if one slips through, the plan stops and lists it. `infra:plan` and `infra:apply` then stop (exit 3, before any change) when the plan shows an adopted row that is not exactly one `Cloudflare.Worker` named `<id>`, when the field is unset and anything is adopted, and when a create or replace row may be adopted at apply time (Alchemy decides that only when it applies, so the plan cannot show it; the plan code covers it). A Worker whose inputs depend on something the same plan creates or replaces is one of those. To follow it exactly: plan and apply without the field; that apply makes the other changes and then stops at the Worker with `OwnedBySomeoneElse`, which is expected; then plan again with the field, and the plan shows `ADOPTS Worker <id>`. Or split the change the Worker's inputs wait on into its own pull request, apply that first, and plan afterwards. The guard does not see a takeover that Alchemy reports as already owned: the database provider, for one, adopts a database of the same name without any flag, with or without this field. A Preview or a local run ignores the field with a note.

If a Worker named `<id>` in the account is not this app's (a Worker from another project, or one made by hand), the plan without the field stops with `OwnedBySomeoneElse`, which is the safe answer. With the field the plan would show `ADOPTS` (or be refused as above) and an apply of an `ADOPTS` plan would overwrite that Worker, so do not add the field until you have checked in the dashboard (Workers & Pages) that the Worker is this app's 1.x Worker: its last deployment should be the app's last `cf deploy`. If it is not, rename or remove the other Worker yourself, or change this app's `id` by a migration, before you plan.

A 1.x app has its own bucket, `<id>-infra-state`, declared in its stack. 2.0 no longer declares it, so the next `vp run infra:plan` lists it for deletion, and `vp run infra:apply <code>` shows it in the plan, where it needs `--allow-destroy`. The first 2.0 apply then stops part-way with `BucketNotEmpty`: R2 refuses to delete a bucket that holds objects, and the 1.x declaration had no force-destroy. No export is lost, but the apply does not finish until the old bucket is empty. So, before that apply:

1. Run `vp run state:bootstrap` (it makes the new bucket).
2. Copy every export across. An export is decrypted state, so this fish script keeps one file at a time in a temporary file, deletes it right after each copy, and deletes it again when the shell exits (including an interrupted run). It lists this app's exports, `state/<id>/`, page by page, and ends in success only if the old list is not empty and the old and new lists match exactly, key and size. Every other outcome stops it with a message: a failed `cf` or `jq` command (it checks `$pipestatus` after each pipeline, and uses `jq -e`), an answer of an unexpected shape, an empty old list, a failed copy, or lists that differ.

   **The `cf` output shape is not confirmed against a live account.** The `jq` paths come from Cloudflare's List Objects reference (https://developers.cloudflare.com/api/resources/r2/subresources/buckets/subresources/objects/methods/list/, read on 3 Dec 2026): objects are `.result[]` with `.key` and `.size`, and paging is `.result_info.is_truncated` and `.result_info.cursor`, passed back as `--cursor`. `cf schema r2 objects list` confirms the `--prefix` and `--cursor` flags in the `cf` this kit pins, but not its output. Nobody has run this script against an account, and `cf r2 objects get` is assumed to write the raw object body to stdout. Run `cf r2 objects list --bucket-name <id>-infra-state --prefix state/<id>/` by hand first and check that its output matches; if it does not, the script stops rather than guessing.

   ```fish
   function list_exports --argument-names bucket prefix
     set cursor ""
     while true
       if test -z "$cursor"
         set raw (cf r2 objects list --bucket-name $bucket --prefix $prefix)
       else
         set raw (cf r2 objects list --bucket-name $bucket --prefix $prefix --cursor $cursor)
       end
       or begin; echo "cf could not list $bucket" >&2; return 1; end
       set page (string join \n -- $raw | string collect)

       echo $page | jq -e -r '.result | arrays | .[] | "\(.key) \(.size)"'
       test "$pipestatus" = "0 0"; or begin; echo "unexpected listing shape from $bucket" >&2; return 1; end

       set more (echo $page | jq -r 'if .result_info.is_truncated == true then "more" elif .result_info.is_truncated == false then "done" else "bad" end')
       test "$pipestatus" = "0 0"; or return 1
       test "$more" = done; and break
       test "$more" = more; or begin; echo "unexpected paging shape from $bucket" >&2; return 1; end
       set cursor (echo $page | jq -e -r '.result_info.cursor | strings')
       test "$pipestatus" = "0 0"; or begin; echo "no cursor to continue from" >&2; return 1; end
     end
   end

   function copy_exports --argument-names old new stack
     set prefix state/$stack/
     set tmp (mktemp); or return 1
     function remove_tmp --on-event fish_exit --inherit-variable tmp
       rm -f $tmp
     end

     set before (list_exports $old $prefix); or return 1
     if test (count $before) -eq 0
       echo "refusing: $old lists no exports under $prefix, so there is nothing to copy or compare" >&2
       return 1
     end
     for line in $before
       set key (string split -m1 ' ' -- $line)[1]
       cf r2 objects get $key --bucket-name $old > $tmp
       and cf r2 objects put $key --bucket-name $new --file $tmp > /dev/null
       set copied $status
       rm -f $tmp
       test $copied -eq 0; or begin; echo "copy failed: $key" >&2; return 1; end
     end

     set after (list_exports $new $prefix); or return 1
     set left (printf '%s\n' $before | sort | string collect)
     set right (printf '%s\n' $after | sort | string collect)
     if test "$left" != "$right"
       echo "refusing to report success: the old and new lists differ (old $(count $before) objects, new $(count $after))" >&2
       return 1
     end
     echo "the new bucket holds all "(count $before)" exports of $stack, with the same sizes"
   end

   copy_exports <id>-infra-state alchemy-state-store-exports <id>
   ```

3. Only when the last line said the new bucket holds all the exports, empty the old bucket yourself (`cf r2 objects bulk-delete`, a deletion only you run) and apply.

The kit's migration for 2.0 is meant to do this for you.

## Reading the live state

```sh
CI=true vp exec alchemy state read <id>/prod --recursive
```

prints every resource record for this stack as JSON. Always run Alchemy by hand with `CI=true` in the same command, as above: with it, a missing or outdated store is refused; without it, Alchemy creates a missing store without asking and offers to upgrade an outdated one. Put the credentials from `.env` in your environment first (in fish, `env CI=true vp exec ...` also works). `CI=true vp exec alchemy state read <id>/prod/output` prints only the stack's outputs (the app's address).

## Taking it all down

To remove the app from the account, run `CI=true vp exec alchemy destroy --stage prod` (run `vp run state:check` first: it must say `current`; with `CI=true` a destroy never creates a store). It removes the Worker and the Access application, but it **keeps both retained databases**, `<id>-users-production` and `<id>-users-preview`: the stack retains them, so Alchemy forgets them and leaves them in the account, no longer tracked and still holding the users' data. An app created later with the same id would take them over by name. If you want them gone, that is a step for you, by hand: take `vp run state:export` and a data export of each database first (for example `cf d1 export`; `cf schema d1` lists the exact commands in the `cf` this kit pins), then delete each one in the dashboard (Storage and databases, D1) or with `cf`. Deleting a database cannot be undone. **The export bucket stays**, with every backup in it. The state store stays for other stacks; `vp exec alchemy state teardown --backend cloudflare` removes it once nothing else uses it, and the export bucket is then deleted by hand when you no longer want the backups. All of these change the account and cannot be undone: export first.

## Guarded production commands

Production is planned and applied only through four commands in `tooling/kit/infra.mjs`. [The design note](design/guarded-apply.md) is the contract; this is what each does.

- `vp run infra:plan` is read-only. It forces `CI=true`, prints the plan and a 12-character plan code (`XXXX-XXXX-XXXX`), the hash of the plan, the commit, the stage, the account, the stack and its folder, the state store and the tool versions. It prints `NO PLAN CODE:` with the reasons when it cannot stand behind the plan.
- `vp run infra:apply <code>` is the person's. It runs from a fresh clone at the fetched tip of `main` of the repository `state:bootstrap` recorded in the retained bucket (never a branch file; your checkout's state is not used and it need not be clean; its guard half, `vp` and `node_modules` are trusted), a frozen-lockfile install in the clone, a lock in the retained bucket, and a fresh plan whose code equals yours. It refuses destroys without `--allow-destroy`, asks for the typed stage name, exports the state, applies, and requires an empty re-plan. Exit codes: 0 done, 2 usage, 3 stopped before any change (the lock stays only if the engine was killed, and the message says so), 4 drift, 5 incomplete (the apply began and did not finish cleanly, including an engine killed after it said it was applying), 130 Ctrl-C twice (leaves at once, lock stays). The lock id is named, and `infra:unlock -- <id>` clears it after you check no apply is running (stale after 120 seconds).
- `vp run infra:drift` is a read-only plan that exits 4 when the account and the state differ.
- `vp run infra:unlock -- <lock id>` is the person's. The store has no lock of its own, so the lock is an R2 object in the retained bucket, written with `If-None-Match: *`, kept alive by a heartbeat every 20 seconds, and never taken over automatically. A lock with no heartbeat for two minutes is stale; only this command removes it, and only with the id the refusal printed. Check that nothing is applying first.

Stacks are a fixed list in `tooling/kit/infra-stacks.mjs`: the app (the repository root, applied from `origin/main`) and `reference` (`apps/reference`, applied from `origin/release`, chosen with `--stack reference` on all four commands). A branch cannot add one. `state:bootstrap` records the repository in the retained bucket at `records/<stack>/repository.json`; `infra:apply` refuses when the bucket has no record or names another repository.
