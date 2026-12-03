# Keeping an app upgradable

<!-- summary: What an app owns; extension points -->

An app made from the kit takes later kit releases with `copier update`. That works only while the app has not edited the files the kit ships: every edit becomes a conflict at the next update. So an app changes **the files it owns** and nothing else, and where it needs different behaviour it sets an option or uses an extension point. This page says which files an app owns and lists the extension points. The design is in [`design/stay-upgradable.md`](design/stay-upgradable.md). An app that was made with a 1.x kit starts at [`migrating-to-2.md`](migrating-to-2.md).

## What the app owns: `kit-app.json`

`vp run kit:init` writes `kit-app.json` at the app's root. It lists what the app owns:

| Field      | Holds                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `upstream` | `tracked` while the app takes kit releases; `standalone` after the person detaches it                                                                                                |
| `kit`      | The kit's address and the release tag the app was made from or last updated to. After `copier update`, set `kit.tag` to the release it took                                          |
| `paths`    | The files and folders the app owns. A folder ends in `/`; an entry without a final `/` names one file exactly                                                                        |
| `values`   | Kit files where the app may set the listed keys, such as `service.yaml` `brand`. A key ending in `.+` lets the app add entries to that map (dependencies) and never change the kit's |

An entry in `paths` must be one of the app's own places (the table below, any `apps/<name>/` other than `web`, or a new theme folder `packages/ui/themes/<name>/`). Anything else the kit ships, such as `tooling/`, `skills/`, `AGENTS.md` or `apps/web/worker/entry.ts`, is refused, and so are the kit's own routes (`__root`, `profile`, `admin.*`) and migrations (every file the kit ships and every number from 9000 up). If an app needs one of those, take it to the kit as a proposed option, or ask the person about detaching.

`vp run kit:upstream-check`, part of `vp run ready`, compares the working tree with the snapshot of the kit in `tooling/kit/kit-files.json` and fails on a kit file that differs. Outputs the generators write (tokens, brand, the route tree, the lock file) may differ, each only as its generator writes it: `apps/web/public/_headers` equals the kit's with the app's frame source applied, and an app that needs more origins needs a future kit option, not an edit. `vp run kit:overlay-check` is the same command, kept for overlays.

`AGENTS.md` has one generated part: the index of docs and skills between the `agents-index` markers. When the app adds a doc under `docs/app/` or a skill under `skills/`, run `vp run agents:generate`; `vp run agents:check`, part of `vp run ready`, fails until the index matches. After `copier update`, run it again: the kit's new index and the app's own may conflict, and the generator rewrites the section from what the app holds. The whole file stays under 8192 bytes, so keep summaries short. A doc's summary is, in this order: a `<!-- summary: ... -->` line directly under its title (it does not show on GitHub); `summary:` in its front matter; the first sentence of its first paragraph. A skill's is its optional short `summary:` front matter line, else the first sentence of its description. A doc's file name and a skill's folder name are lowercase letters, digits and hyphens (`docs/app/runbook.md`); the generator refuses any other and names it. It refuses a title or summary that holds comment syntax, `agents-index`, "stay upgradable" or "kit-rule" (the upgrade checks find the rule block by those words) and names the file; reword it. It checks each finished index line the way the upgrade checks do, so lookalike characters and file names are caught too, and it refuses to write an AGENTS.md whose rule block would read as malformed.

## Where each kind of change goes

| You want to                              | Put it in                                                                                                                                                                                       |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Add a page                               | `apps/web/src/routes/<name>.tsx`, and its components in `apps/web/src/app/`                                                                                                                     |
| Add a link to the left rail              | `apps/web/src/app/navigation.ts` (`appNavigation`), merged above the kit's Administration group                                                                                                 |
| Add or override styles                   | `apps/web/src/app/app.css`, imported last by `src/style.css`                                                                                                                                    |
| Add a Worker route (an API for the app)  | `apps/web/worker/app/routes.ts` (`appRoutes`): called after sign-in and the role check, before "not found". Never called for `/profile` or `/admin` pages, and `/api/admin/` is for admins only |
| Declare a tool the app offers            | `apps/web/worker/app/tools.ts` (`appTools`); the kit passes the list to each route as `context.tools`                                                                                           |
| Declare a resource, binding or secret    | `infra/app.ts`, read by the stack; the app edits this file, never `alchemy.run.ts`; `context.secret` names a secret                                                                             |
| Add a D1 table                           | `migrations/00NN_<name>.sql`, numbered below 9000 and above the app's last                                                                                                                      |
| Add static files                         | `apps/web/public/app/`                                                                                                                                                                          |
| Add end-to-end tests and fixtures        | `apps/web/tests/`; unit tests sit beside the code they test, in the folders above                                                                                                               |
| Write the app's own rules for agents     | `AGENTS.app.md`, which `AGENTS.md` tells agents to read; it adds to the kit's rules and never weakens them                                                                                      |
| Write the app's own docs and decisions   | `docs/app/` (decisions in `docs/app/decisions/`)                                                                                                                                                |
| Name the app, set sign-in, domain, theme | `service.yaml` keys listed in `kit-app.json` `values` (the options in [`overlay.md`](overlay.md), rule 3)                                                                                       |
| Start a theme                            | `packages/ui/themes/<name>/` (a new folder; the kit's themes stay the kit's), then set `brand.theme`                                                                                            |
| Add a headless service                   | `apps/<name>/`, with its own `service.yaml`                                                                                                                                                     |
| Turn on an add-on (after 2.0)            | `addons` in `service.yaml`; see [Reserved add-ons](#reserved-add-ons). The names are held now so they arrive without a breaking change                                                          |

When none of these fits, say so and propose an option for the kit. A gap the kit finds becomes an option, not an edit to a kit file.

## Reserved add-ons

`service.yaml` accepts an optional `addons` map. The kit reserves two names in it. **Nothing acts on them yet:** setting them changes no behaviour, and the manifest check only validates their shape, so the add-ons that arrive after 2.0 do not break an app that already sets them. Any other name under `addons` is an error that says the names are reserved.

```yaml
addons:
  intentUi:
    pages: ["/admin/design"]
  underTheHood:
    enabled: false
```

| Name           | Shape                                                                                 | Plan                                                                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `intentUi`     | `pages`: a list of route paths, each starting with `/` (no query, fragment or spaces) | Intent UI is not shipped by default; Kumo stays the base of every app. It is an opt-in, with a design hub that comes after 2.0. `pages` will name the pages where it may run in production. |
| `underTheHood` | `enabled`: `true` or `false`; left out, it counts as `false`                          | A later admin-only panel, off by default, that shows only the viewer's own requests.                                                                                                        |

The map and each key in it are optional. `addons` is already one of the `service.yaml` keys an app may set (`values` in `kit-app.json`).

## When a check fails

`kit:upstream-check` names each file, why it is the kit's, and three ways forward: move the change to a file the app owns, use an option or extension point, or ask the person about detaching. It never helps to change `kit-app.json` `paths` to make a file the app's: the checker accepts only the places in the table above.

## Two things only the person decides

**Detaching** makes the app a standalone repository with no further direct update support from the kit: no `copier update`, no kit migrations, no `align-app`. The person approves it in conversation, in their own words; an agent may then run `vp run kit:detach -- --approved-by "<name>" --reason "<one line>"` (add `--dry-run` to see the record first). It refuses without both flags, and the approver is the person by name, never an agent. It needs a clean Git tree, so the detach is a commit of its own. It writes `decisions/<number>-detach-from-kit.md` (the date, who approved, the reason, the last kit release and what stops working), sets `upstream` to `standalone` in `kit-app.json`, adds `_detached: true` to `.copier-answers.yml` and replaces the rule in `AGENTS.md` with a one-line note. Every run of `vp run kit:upstream-check` afterwards passes with nothing to compare and prints "The app was detached from the kit, approved by <name> on <date> (<record path>)."; a standalone app whose record goes missing, or that still has the rule block, fails the check, and baseline rule BL-801 is an error. Detaching is reversible only by hand, and the record says how.

`copier update` refuses a detached app. The kit's `copier.yml` has a migration with no `version`, so Copier runs it on every update (to a tag, a branch, a commit between tags, or several releases at once). It runs before Copier changes anything and stops with one line when `kit-app.json` says `standalone` or `.copier-answers.yml` has a `_detached: true` line (the line `kit:detach` writes, or the same with yes, on or y, quoted or not; comment lines are skipped). `kit-app.json` is the marker: a quoted key, a `!!bool` tag or an alias in the answers file is not matched, and the manifest covers those. It runs only with `--trust`, so the documented update command is `copier update --trust --vcs-ref <tag>`; without `--trust` Copier refuses to update any app, detached or not.

**`copier recopy` is not guarded.** Copier runs no migrations in a recopy (or in `copier copy --overwrite`), so it can put the kit's files back over a detached app, the rule block in `AGENTS.md` included, and drop `_detached` from the answers file. Nothing stops it. `vp run ready` fails afterwards, because a standalone app that carries the rule block fails `kit:upstream-check` and baseline rule BL-801. `kit-app.json` is the durable marker; restore the app's files from Git.

**Removing the rule** is a different choice. The person may not want the reminder in `AGENTS.md`, and the app still takes kit releases. Run by the person, at a terminal, as `vp run kit:remove-rule -- --approved-by "<name>" --reason "<one line>"` (both are required). It writes a dated record in `docs/app/decisions/` that names the person, notes it in `kit-app.json` (`ruleRemoved`), and deletes the rule block. The app stays `tracked`, and the check still reports every kit file that differs, as warnings that do not fail. The command refuses when `CI` is set or when it is not attached to a terminal, and it refuses an agent's or a model's name as the approver. Both refusals are a speed bump, not a lock: a program can supply a terminal and a name. The control is the named record. Every run of `vp run kit:upstream-check` reads it and prints who removed the rule, when, and where the record is ("The stay-upgradable rule was removed by \"Sam Example\" on 2026-12-03 (docs/app/decisions/0001-remove-upgrade-rule.md)."), and the pull request that carries it shows the change. A missing rule block without a valid record fails the check and baseline rule BL-801, and so does a record that is missing, has no decider or date, or is dated differently from `ruleRemoved.on`.

The two commands are separate on purpose. Detaching does not remove the rule as a choice (the rule block becomes the standalone note), and removing the rule does not detach the app. An agent runs `kit:detach` only after the person has expressly approved it, never on its own judgement and never to make a check pass; it never runs `kit:remove-rule`, and never removes the block or widens `paths` to make a check pass.
