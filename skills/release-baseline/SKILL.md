---
name: release-baseline
description: Cuts a baseline release of the secretcity-dev-kit (changelog, version bumps, the full ready check, tag) and says how consuming repos take it. Use when asked to release, version or tag the kit or baseline, in the secretcity/secretcity-dev-kit repository only. Not for apps that consume the kit (use align-app), and not in any repository except the kit.
---

Optional maintainer workflow: only the people who publish releases of the kit need this skill.

# Release the baseline

A release is a Git tag on this repository. Apps take it with Copier; monorepos vendor the five baseline packages (`ui`, `app-worker`, `baseline-check`, `preview-verify`, `create-app`) by tag. Pushing and tagging are a person's actions; you prepare the commit and the exact commands.

## Procedure

1. Confirm the repository is `secretcity/secretcity-dev-kit` and the branch is clean. Pick the next version: a minor release adds rules or fields (a rule becomes an error one minor release after it ships as a warning); a patch fixes defects only. See Versioning in [`docs/baseline.md`](../../docs/baseline.md).
2. Add a `## <version> (<YYYY-MM-DD>)` heading (for example `## 0.8.1 (2026-11-20)`) at the top of [`CHANGELOG.md`](../../CHANGELOG.md) with **Added**, **Changed** and, for anything an existing app must do, **Migrating an app on <previous>** as numbered steps.
3. Bump the version in six places and keep them equal: `version` in `package.json`, `baseline.version` in `service.yaml` (the template's own), `BASELINE_VERSION` in `packages/baseline-check/src/baseline-rules.ts`, the heading line `The secretcity baseline (<version>)` plus the **Baseline version** bullet in `docs/baseline.md`, the current-release sentence in `README.md` ("Releases and docs": version, tag and date; also the literal `v<version>` tag in the `copier copy` example at the top, the "is the current release tag" sentence and the `copier update` example under "Taking a release") and the literal current tag in `AGENTS.md` step 2 of "Starting a new app" and the template's copy of `service.yaml`, `packages/create-app/template/app/service.yaml.tmpl` (written by `vp run create-app:sync-template` in step 4, not by hand). Add an entry for the new version to `_migrations` in `copier.yml` (`version: v<version>`, the same update guard as the entry above it), so `copier update` to this release stops for a detached app. If a baseline package changed, bump its `version` too.
4. Regenerate what drifted: `vp run create-app:sync-template`, `vp run tokens:generate`, `vp run brand:generate`, `vp run cf:types`, `vp run baseline:sync-migrations`.
5. Run `vp run ready`. It includes `baseline:check` on the template and `baseline:portable`, which proves each vendored package type-checks and tests alone (no path or import leaves its folder, dependencies are `workspace:*` or `catalog:`). **Done when** it passes in full on the release commit.
6. Commit: `git commit -am "Release <version>"`. Stop here and hand over.

## Hand to the person

```sh
git push origin <branch>        # merge to main through the pull request
git tag -a v<version> -m "Baseline <version>"
git push origin v<version>
```

Then each consumer takes it:

- **Overlay of the kit** (a copy with `kit-overlay.json`, [`docs/overlay.md`](../../docs/overlay.md)): `git fetch upstream --tags`, merge the tag on a branch, set `core.tag` in `kit-overlay.json`, regenerate, `vp run ready` (it runs `kit:overlay-check`), then tag `v<version>+<overlay>.1`.

- **Standalone app** (made by Copier): on a clean branch `copier update --vcs-ref v<version>`, resolve conflicts, update `baseline.version` in `service.yaml`, run `vp run tokens:generate`, `vp run brand:generate` and `vp run baseline:sync-migrations`, then `vp run ready`. Use `align-app` for the rule fixes.
- **Monorepo that vendors the baseline** (`cloudflare`): `vp run baseline:sync -- --ref v<version>`, review the diff of `tools/baseline`, commit it together with the updated `baseline.lock.json` in one commit, then `vp run ready` and `align-app` for apps whose checks changed.

## Done when

- `vp run ready` passes on the release commit.
- `CHANGELOG.md`, `package.json`, `service.yaml` and `docs/baseline.md` name the same version.
- The handover contains the push and tag commands and the two consumer procedures.

## Never

- Never push, tag, publish or create a release yourself.
- Never move or delete a published tag; ship a patch release instead.
- Never edit a baseline migration after a release applied it; add a new numbered file.
- Never let a vendored package import from outside its folder.
