---
name: release-baseline
description: Cuts a baseline release of the secretcity-dev-kit (changelog, version bumps, the full ready check, tag) and says how consuming repos take it. Use when asked to release, version or tag the kit or baseline, in the secretcity/secretcity-dev-kit repository only. Not for apps that consume the kit (use align-app), and not in any repository except the kit.
summary: Cut a kit release (maintainers)
---

Optional maintainer workflow: only the people who publish releases of the kit need this skill.

# Release the baseline

A release is a Git tag on this repository. Apps take it with Copier; monorepos vendor the five baseline packages (`ui`, `app-worker`, `baseline-check`, `preview-verify`, `create-app`) by tag. Pushing and tagging are a person's actions; you prepare the commit and the exact commands.

## Procedure

1. Confirm the repository is `secretcity/secretcity-dev-kit` and the branch is clean. Tags must be standard version numbers (PEP 440), because Copier refuses anything else: `v2.0.0-rc.1` works and `v2.0.0-rehearsal.1` does not. Pick the next version: a minor release adds rules or fields (a rule becomes an error one minor release after it ships as a warning); a patch fixes defects only. See Versioning in [`docs/baseline.md`](../../docs/baseline.md).
2. Add a `## <version> (<YYYY-MM-DD>)` heading (for example `## 0.8.1 (2026-11-20)`) at the top of [`CHANGELOG.md`](../../CHANGELOG.md) with **Added**, **Changed** and, for anything an existing app must do, **Migrating an app on <previous>** as numbered steps.
3. Align the root and changed package versions, `service.yaml`, `BASELINE_VERSION` in `packages/baseline-check/src/baseline-rules.ts`, the heading and version bullet in `docs/baseline.md`, README release and Copier examples, pattern pins in docs, skills and the generator, and the reference release example. Keep historical thresholds intact.
4. Regenerate with `vp run tokens:generate`, `vp run brand:generate`, `vp run frame:generate`, `vp run baseline:sync-migrations`, `vp run agents:generate` and `vp run create-app:sync-template`. Format, stage new sources and run `vp run kit:files` last. Review and stage the snapshot.
5. Run `vp run ready`, the reference build and the browser journey. Rehearse a copy, an upgrade with an app-owned theme and page, the isolated generator and a detached refusal. Verify release metadata in the build.
6. Use a branch and PR. Record the checks, independent review of the exact head and rollback. The owner controls merging and release.

## Hand to the person

After the PR merges, verify the merged tree matches the reviewed head and the checks passed. Fetch tags and verify the new name is unused. On that exact merge commit:

```sh
git tag -a v<version> <verified-merge-sha> -m "Baseline <version>"
git push origin refs/tags/v<version>
git push origin 'v<version>^{commit}:refs/heads/release'
```

The last command must fast-forward. Wait for the reference release workflow. The site needs its own owner plan and apply with the existing domain setting. Follow the reference site guide in the kit repository.

Then each consumer takes it:

- **Overlay of the kit** (a copy with `kit-overlay.json`, [`docs/overlay.md`](../../docs/overlay.md)): `git fetch upstream --tags`, merge the tag on a branch, set `core.tag` in `kit-overlay.json`, regenerate, `vp run ready` (it runs `kit:overlay-check`), then tag `v<version>+<overlay>.1`.

- **An app made with Copier**: on a clean branch `copier update --trust --vcs-ref v<version>`, resolve conflicts, set `kit.tag` in `kit-app.json` and `baseline.version` in `service.yaml`, refresh dependencies and the agent index, run `vp run tokens:generate`, `vp run brand:generate` and `vp run baseline:sync-migrations`, then `vp run ready`. Use `align-app` for the rule fixes.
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
