# A copy of the kit with its own overlay

<!-- summary: A team's own kit: a copy that only adds files -->

Some copies of the kit are kits themselves: a team's kit with its own theme, code host and sign-in defaults, from which that team makes its apps. Such a copy is an **overlay**. It adds files and sets option values; it never edits a kit file. Changes to the kit's own code are made here, in the kit, released as a tag, and merged into the overlay. That way the overlay takes every release without conflicts, and a fix found there can come back here.

## The rules

1. **Fork with history.** Clone this repository with its tags and push it to the overlay's own host. Do not copy the files: apps made from either kit then keep a `_commit` the other can resolve.
2. **Add, never edit.** The overlay owns the files and folders it lists in `kit-overlay.json`. Every other file is the kit's.
3. **Options, not edits.** Where the overlay needs another behaviour, it sets an option the kit already has. The options a copy may set are `service.yaml` `brand.theme`, `forge`, `access.loginMethod`, `access.emailDomains`, `alchemy.stateStore` and `cloudflare.domain`, and the `copier.yml` defaults. When an option is missing, add it to the kit first.
4. **Kit changes start in the kit.** Make the change on a branch of this repository, release it, then merge the release tag into the overlay. A fix first written in the overlay goes to the kit as a cherry-pick, after `vp run kit:overlay-check -- --outgoing <commit>` says it is clean.
5. **One version.** `baseline.version` is always the kit's release, so `baseline-check` behaves the same in both. The overlay tags its own releases `v<kit version>+<overlay>.<n>`, such as `v1.1.0+acme.1`; Copier sorts these as PEP 440 versions, after the kit's `v1.1.0`.

## The manifest

`kit-overlay.json` at the overlay's root:

```json
{
  "repository": "acme/kit-overlay",
  "core": { "remote": "upstream", "tag": "v1.1.0" },
  "paths": ["packages/ui/themes/acme/", "AGENTS.overlay.md", "CHANGELOG.overlay.md"],
  "values": {
    "service.yaml": ["brand.theme", "forge", "access.loginMethod", "access.emailDomains"],
    "copier.yml": ["forge.default"]
  },
  "forbidden": ["git.acme.internal", "@acme.example"]
}
```

| Field        | Holds                                                                                                                                                                                                                                                                   |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `repository` | The overlay's own repository as `owner/name`. Required. In CI (`GITHUB_REPOSITORY` set) the check treats the folder as an overlay only when it equals this, and `service.yaml` keeps the kit's `repository`, which the committed snapshot's `kit.repository` must equal |
| `core`       | The kit release the overlay is built on, and the remote it comes from. `tag` is a release tag (`v1.2.0`), never `HEAD` or a branch. Update it when a new release is merged                                                                                              |
| `paths`      | The files and folders the overlay owns, as paths from the root; a folder ends in `/`. Limited like an app's (`upgrades.md`), plus `AGENTS.overlay.md` and `CHANGELOG.overlay.md`; never a kit file, the manifests or the snapshot                                       |
| `values`     | Kit files in which the overlay may set the listed keys (dotted paths). Any other difference in those files fails                                                                                                                                                        |
| `forbidden`  | Text that must never reach the kit: internal hostnames, address domains, team names. `--outgoing` refuses a commit that carries any                                                                                                                                     |

`vp run kit:overlay-check` (the same command as `vp run kit:upstream-check`, which every app runs too; [`upgrades.md`](upgrades.md)), part of `vp run ready`, compares the working tree with `core.tag` and fails on any kit file the overlay changed. The outputs the generators write from the theme, brand and frame settings are allowed to differ (`GENERATED` in `tooling/kit/check-overlay.mjs`), and `vp run ready` already holds each to its source. Entries in `paths` follow the same grammar as an app's: an entry ending in `/` is a folder, and any other entry names one file exactly. The check also holds `tooling/kit/kit-files.json`, the kit's description of its own files, current (`vp run kit:files` rewrites it). In the kit, with no `kit-overlay.json`, the check passes with nothing to do.

An overlay has the same powers as an app and no more: its paths follow the same limits and it builds on a release tag. A `kit-overlay.json` forged in an app therefore gains nothing: the folder is an overlay only when `service.yaml`'s repository is the kit's (an app has its own), the file's `repository` is the repository the check runs in, and the kit file it changes is still reported.

A fork of the kit that keeps the kit's `service.yaml` `repository` fails its own CI, because the repository the CI runs in is not the kit's. That is intended. Until the fork either sets its own `service.yaml` `repository` and becomes an app of the kit, or adds a `kit-overlay.json` that declares its own repository, it has no manifest to check against. Copier leaves `kit-overlay.json` out of the apps an overlay makes.

## The overlay's own rules for agents

An overlay may add rules for agents in `AGENTS.overlay.md` at its root, such as which CLI to use or what must stay private. [`AGENTS.md`](../AGENTS.md) tells agents to read it. It adds rules; it never weakens the kit's.

## Taking a kit release into the overlay

```sh
git fetch upstream --tags
git switch -c core/v1.2.0
git merge v1.2.0
```

Set `core.tag` in `kit-overlay.json` to the new tag, run `vp run tokens:generate`, `vp run brand:generate` and `vp run create-app:sync-template`, then `vp run ready`. A conflict means the overlay edited a kit file: move that change into the kit or into one of the overlay's own paths. Merge through the overlay's review, then tag `v1.2.0+<overlay>.1`.

## Sending a fix to the kit

```sh
vp run kit:overlay-check -- --outgoing <commit>
```

It passes only for a commit that touches no file of the overlay's and carries none of its `forbidden` text, and prints the cherry-pick onto a kit branch. Open the change on the kit, release it, and take the release as above; drop the overlay's own copy of the commit when the release arrives.
