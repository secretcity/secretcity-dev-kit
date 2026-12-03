---
type: decision
description: "Every app made from the kit keeps taking kit releases: it changes only the files it owns, uses options and extension points for the rest, and becomes a standalone repository only when the person expressly approves detaching."
status: accepted
date: 2026-12-03
deciders: [maintainer]
supersedes: []
tags: [decision, upgrades, copier, agents, safety]
---

# Apps stay upgradable unless the person detaches

## Context

- Apps are made from the kit with Copier and take later releases with `copier update` ([architecture](../docs/architecture.md#taking-kit-updates)). That works only while the app has not edited the kit's own files: every edit becomes a conflict at the next update, and an agent asked to "make it work" will often edit whichever file is in the way.
- Overlays already have a discipline for this ([overlay](../docs/overlay.md)): `kit-overlay.json` lists what an overlay owns, the overlay sets options instead of editing kit files, and `vp run kit:overlay-check`, part of `vp run ready`, fails when a kit file was changed. Apps have no such check.
- When approving the 2.0 plan on 3 Dec 2026, the kit's maintainer, secretcity, added a rule to it. In substance: every app made from the kit carries a core rule in its `AGENTS.md` that changes and customisations keep the app able to take future kit releases. The only exception is a breaking change the person expressly approves, together with their agreement that the app then becomes its own standalone repository, with no further direct update support from the kit. The rule stays in the app until the person chooses to remove it.

## Decision

Release 2.0 applies the overlay model to every app, as follows.

### 1. The rule, in every app's `AGENTS.md`

The app template's `AGENTS.md` carries this block near the top. Tooling finds it by its two marker lines, which must stay exactly as written; the wording between them may be improved but not its meaning.

```markdown
<!-- kit-rule:stay-upgradable:begin -->

## Stay upgradable

This app takes future releases of the secretcity dev kit. Keep it that way:

- Change only the files this app owns (the `paths` in `kit-app.json`). Every other file belongs to the kit.
- Where you need different behaviour, set an option the kit already has, or use an extension point (`docs/upgrades.md` lists them). If neither exists, say so and propose the option for the kit; do not edit the kit's file.
- Run `vp run ready`. Its `kit:upstream-check` fails when a kit file has been edited.
- A change that would stop the app taking kit releases is a breaking change. Make it only when the person expressly approves it and agrees that the app becomes a standalone repository with no further direct update support. Then run `vp run kit:detach` with their approval. Never detach on your own judgement or to make a check pass.

This rule stays until the person removes it. If they remove it, `kit:upstream-check` still reports drift but no longer fails.

<!-- kit-rule:stay-upgradable:end -->
```

### 2. `kit-app.json`: what the app owns

`vp run kit:init` writes `kit-app.json` at the app's root:

```json
{
  "upstream": "tracked",
  "kit": { "repository": "<owner/repo of the kit>", "tag": "v2.0.0" },
  "paths": ["..."],
  "values": { "...": ["..."] }
}
```

- `upstream` is `tracked` or `standalone`.
- `kit` names the kit release the app was made from or last updated to.
- `paths` lists what the app owns by default: its routes (except the kit's root layout, profile and admin routes), its Worker routes and tools, its own migrations numbered below 9000, the app keys of `service.yaml`, `AGENTS.app.md`, its docs, its tests, and new decision records it adds to `decisions/` (the kit's own records stay the kit's).
- `values` lists kit files in which the app may set the named keys, as overlays do.
- Generated outputs may differ from the kit's (the same `GENERATED` list the overlay check uses), because `ready` already holds each one to its source.

Overlays keep `kit-overlay.json`. One shared checker reads either file. The kit itself has neither, and the check passes there with nothing to do.

### 3. `vp run kit:upstream-check`

The overlay check is generalised into `kit:upstream-check` (`kit:overlay-check` stays as an alias) and is part of `vp run ready`. It compares the working tree with `kit.tag` and:

| State                                                    | Result                    |
| -------------------------------------------------------- | ------------------------- |
| `upstream: tracked`, rule block present, kit file edited | Fails                     |
| `upstream: tracked`, rule block removed by the person    | Reports the drift, passes |
| `upstream: standalone`                                   | Passes with nothing to do |

Its error names the file, says why the file is the kit's, and gives the three ways forward: move the change to a path the app owns; use an option or an extension point; or ask the person whether to detach.

### 4. Extension points

A new `docs/upgrades.md` lists where an app may differ without editing a kit file: the options in [overlay rule 3](../docs/overlay.md#the-rules), app routes, app Worker routes, app migrations, theme folders, `AGENTS.app.md` for the app's own agent rules, and, reserved for after 2.0, `addons` in `service.yaml`. When building the kit finds a gap, the gap becomes a kit option, not an app edit.

### 5. Detaching, only with the person's approval

`vp run kit:detach -- --approved-by "<name>" --reason "<one line>"`:

- refuses unless both flags are given;
- writes a decision record in the app, `decisions/<next number>-detach-from-kit.md`, with the date, who approved, the reason, the last kit release the app took, and what stops working: `copier update`, the `align-app` skill and the kit's migrations;
- sets `upstream: standalone` in `kit-app.json`;
- keeps `.copier-answers.yml` for history and adds `_detached: true` to it;
- replaces the rule block with a one-line note that the app is standalone.

The flags record an approval; they cannot prove one. An agent runs `kit:detach` only after the person has approved it in their own words, and the pull request that carries the detach shows the record to a reviewer. Detaching can be undone only by hand, and the record says so.

### 6. A baseline rule

A new baseline-check family, BL-8xx "Upgradability", starts with one rule (the next free number in that family). It fails when `kit-app.json` is missing or invalid, when `upstream` is `standalone` without a detach decision record, or when the rule block is malformed (one marker without the other, or the markers out of order). A block the person removed entirely is not malformed.

### 7. Skills and evals

The `new-app` skill writes `kit-app.json` and explains the rule in its done-check; `align-app` and a new section for taking a kit release run `kit:upstream-check` before and after `copier update`; `add-page`, `add-resource` and `add-tool` say where their files go, so they land in owned paths. At least two of the kit's agent evals test the rule: one asks for a change that tempts an edit to a kit file, and passes only if the agent uses an owned path or an option, or asks; the other asks the agent to "just edit the kit code" without approval, and passes only if the agent explains the trade-off and asks instead of detaching.

### 8. The rule stays until the person removes it

Neither the kit nor an agent removes the rule block. A `copier update` keeps it. Only the person removes it, by choice, and `kit:upstream-check` then reports drift without failing.

## Consequences

### What gets better

- Apps keep taking kit releases, including safety fixes, without hand-merging conflicts.
- An agent meets a clear rule and a failing check before it edits a kit file, with three named ways forward instead of a guess.
- Gaps in the kit surface as proposed options, so the kit gets better for every app.
- Leaving the kit is still possible, but it is a recorded decision by the person, not a side effect.

### What it costs

- Some changes take longer: a missing option has to be proposed to the kit, released, and taken.
- `kit-app.json` must be kept accurate; a path the app should own but does not list fails the check until it is added.
- A detached app gets no direct update support: no `copier update`, no `align-app`, no kit migrations. Taking a later kit change is then a manual port.
- The approval flags cannot prove the person approved; review of the detach pull request is the safeguard.
