# How changes are made

<!-- summary: How changes reach the kit -->

This page describes how changes reach the kit. It is not a rule for your app, and you do not need it to clone the kit, deploy it or build an app from it. The rules your app keeps are in the [baseline](baseline.md).

1. Work on a branch and open a pull request; nothing is pushed straight to `main`.
2. Run `vp run ready` before review. It runs the format, lint, type, test, generated-file and `baseline-check` gates. A test run that is interrupted can leave temporary folders in `dist/kit-tests`; the folder is git-ignored, skipped by `catalog:validate` and safe to delete.
3. Check the change on a Preview deployment where it touches a page or the Worker ([delivery](delivery.md), [`verify-preview`](../skills/verify-preview/SKILL.md)).
4. A reviewer of a different model from the builder reviews the head commit, and the agent squash-merges it once checks and the review pass; a merge to `main` deploys nothing. A person applies production and any data migration, from one release card with the Preview and the impact in plain words.

Architecture decisions are recorded in [`../decisions/`](../decisions/README.md), so the reasons outlive the people who made them.
