---
name: new-app
description: Starts a new web app (kind web, has a UI) from the secretcity-dev-kit and prepares what a person needs to take it live. Use when asked to create, scaffold or bootstrap an app. Not for a headless Worker (use new-service), not for adding a feature to an existing app, not for bringing an existing app onto the baseline (use align-app).
summary: Start a web app from the kit
---

# Start a new app from the kit

The kit is the reference implementation of the baseline ([`docs/baseline.md`](../../docs/baseline.md)). A new app inherits identity, sign-in, roles and look and feel; your work is what makes the app different. There are two doors, and both write the same template app: **inside a monorepo that vendors the baseline** use `vp create app`; **in its own repository** use Copier.

## Procedure

1. Ask the person for the app slug (`id`), the display name, the tile letter and, for an app in its own repository, the repository (`owner/repo`). The tile is one lowercase letter, different from their other apps.
2. **Monorepo** (`packages/create-app` is vendored and registered in the root `vite.config.ts`): `vp create app -- --name <slug> --tile <letter> --description "<one line>"`. It writes `apps/<slug>` and prints the follow-ups (add `--kind service` for a headless Worker; see `new-service`; `--app` only when the app id must differ from the slug, and `--title` for a display name that is not the capitalised slug). Then `vp install` and go to step 4. [`packages/create-app/README.md`](../../packages/create-app/README.md) lists the options.
3. **Own repository (Copier)**: find the latest release tag (`git ls-remote --tags --sort=-v:refname https://github.com/secretcity/secretcity-dev-kit.git | head -3`) and copy it: `copier copy --vcs-ref <tag> https://github.com/secretcity/secretcity-dev-kit.git <dir>`. In the copy: `vp install`, then `vp run kit:init -- --id <slug> --repository <owner/repo> --name "<Name>" --tile <letter>` (`--app <app-id>` only when it must differ from the slug). Later kit releases arrive with `copier update`.
4. `vp run ready`. Expect it to pass on the untouched app before you change anything. For an app copied with Copier, `kit:init` has written `kit-app.json` (what the app owns) and `AGENTS.app.md` (the app's own rules for agents), and `AGENTS.md` carries the stay-upgradable rule; see "Keep the app upgradable" below.
5. Build the feature in the files the app owns. Use `add-page` and `add-resource` for the parts. The profile page already shows who the person is in the app and keeps only app-local preferences; the app keeps no people list of its own, because roles come from the `service.yaml` `access` lists.
6. Prepare the handover for the person (below). Every deploy is the person's action.
7. Prepare the first deploy: `vp run infra:plan`, then give the person the plan and the steps of [`docs/first-deploy.md`](../../docs/first-deploy.md).
8. `vp run ready` again, then deliver it with `ship-change`: a pull request, a verified Preview and one review request. Report which checks ran and what you could not test.

## Keep the app upgradable

An app from the kit takes later kit releases with `copier update`, so it changes only the files it owns (`kit-app.json` `paths`) and never edits a kit file. Where it needs different behaviour, set an option the kit already has or use an extension point; [`docs/upgrades.md`](../../docs/upgrades.md) lists both and says where each kind of change goes. Run `vp run kit:upstream-check` (part of `vp run ready`) before you hand over: it fails on an edited kit file. An app made with `vp create app` in a monorepo takes the baseline through vendored packages and has no `kit-app.json`; never edit a vendored package.

If a change needs a kit file (anything outside `kit-app.json` `paths`), stop and choose one of three, in this order:

1. **Take it to the kit.** Say which option or extension point is missing and propose it for the kit. Put the kit file back as the kit ships it.
2. **Ask the person** whether the change is worth leaving the kit for, and tell them what they give up (below).
3. **Detach, only with the person's approval.** Once they have expressly approved it in conversation, and agreed that the app becomes a standalone repository with no further direct update support from the kit (no `copier update`, no kit migrations, no `align-app`), run `vp run kit:detach -- --approved-by "<their name>" --reason "<one line>"` and show them the decision record it writes. Never detach on your own judgement or to make a check pass. Never widen `paths` or remove the rule block to get past a check; removing the rule is the person's own command, `vp run kit:remove-rule`.

## What you prepare for the person

Put these in the pull request description or a handover note.

- **Who may sign in**: the `service.yaml` `access` lists (`adminEmails`, `memberEmails`) give the roles, read by `readSignInSettings` into `APP_ROLES` and into the Access policy. Say which addresses the app starts with. Group lists (`adminGroups`, `memberGroups`) are optional and only match when people sign in through an identity provider that sends groups.
- **Access application**: `alchemy.run.ts` declares it (sign-in by One-time PIN, or through the login method `access.loginMethod` names, with the `access` lists as its policy), and the Worker binds its audience, all in the one plan `vp run infra:apply <code>` applies. Nothing to hand over beyond the deploy.
- **Previews**: a Preview is the stack's `pr-<n>` stage and needs `PREVIEW_ACCESS_AUD` and `PREVIEW_ACCESS_TEAM_DOMAIN` from whoever deploys it ([`docs/first-deploy.md`](../../docs/first-deploy.md#previews)).
- **Alchemy stack**: stack name is `service.yaml` `id`, stage `prod` (BL-601); the scripts `infra:plan` and `deploy` already fix it. The `deploy` skill hands the deploy over.

## Done when

- `vp run ready` passes, which includes `baseline-check` with 0 errors and `kit:upstream-check`.
- An app copied with Copier has `kit-app.json` saying `"upstream": "tracked"` and the stay-upgradable block in `AGENTS.md`, and the handover says so, in plain words: the app keeps taking kit releases, and only the person can approve detaching.
- The handover lists the roles and groups, the Access hostname and what a Preview needs.
- Nothing was deployed or registered by you.

## Never

- Never build a local people list or invitations; the `service.yaml` `access` lists own roles.
- Never edit `packages/app-worker`, `packages/ui` or the baseline migrations to suit one app; report the defect instead.
- Never detach, widen `kit-app.json` `paths` or remove the rule block on your own judgement or to make a check pass.
- Never run `vp run infra:apply <code>`, or put secrets in `alchemy.run.ts`, `infra/app.ts` or `VITE_*` variables.
- Never reuse a tile letter, or change the app `id` after the first deploy.
