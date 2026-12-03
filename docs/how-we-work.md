# How changes are made

<!-- summary: How changes reach the kit: branches, checks, review -->

This page describes how changes reach the kit. It is not a rule for your app, and you do not need it to clone the kit, deploy it or build an app from it. The rules your app keeps are in the [baseline](baseline.md).

1. Work on a branch and open a pull request; nothing is pushed straight to `main`.
2. Run `vp run ready` before asking for review. It runs the format, lint, type, test, generated-file and `baseline-check` gates.
3. Check the change on a Preview deployment where it touches a page or the Worker ([delivery](delivery.md), [`verify-preview`](../skills/verify-preview/SKILL.md)).
4. A person reviews and merges, and a person deploys.

Architecture decisions are recorded in [`../decisions/`](../decisions/README.md), so the reasons outlive the people who made them.
