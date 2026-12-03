# Troubleshooting, costs and upgrades

<!-- summary: Symptoms, costs and upgrades -->

Start with the symptom. Each entry says what it means and the one thing to do. The deploy itself is described in [first deploy](first-deploy.md) and the state store in [state](state.md).

## The app answers 503

The Worker fails closed. Until `access.teamDomain` in `service.yaml` and the Access audience are both set, every API request is refused with 503 rather than trusted. In production the stack declares the Access application and gives the Worker its audience, so run `vp run infra:apply <code>`: it asks for your team domain and creates both in one plan. Then commit `service.yaml`. On a Preview, the same 503 means `PREVIEW_ACCESS_AUD` or `PREVIEW_ACCESS_TEAM_DOMAIN` was empty when it was deployed; that is deliberate, and deploying it again with both set fixes it.

## "Not on the list"

You signed in through Access, but your address is not in the lists the app checks. Add it to `adminEmails` or `memberEmails` under `access` in `service.yaml`, then run `vp run infra:apply <code>` again so Access and the app both learn of it. Addresses are compared in lower case. [Sign-in and roles](baseline.md#sign-in-and-roles) has the rules.

## `vp run infra:plan` says the state store is missing or outdated

`infra:plan` never creates or upgrades anything, so on an account without a current Alchemy state store it stops. Run `vp run state:check` to see which (exit code 10 is missing, 11 is outdated, 20 is "cannot tell"; [state](state.md#check-and-bootstrap) lists them), then run `vp run state:bootstrap` yourself and type `yes`. `vp run infra:apply <code>` never creates the store either.

## A second machine, or a CI job

Nothing to copy. With the same `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, the first `vp run infra:plan` there finds and adopts the existing state store ([state](state.md#the-state-store)).

## The deploy stops without a terminal

By design. `vp run infra:apply <code>` asks you to type the stage name before every change, and there is no flag that answers for you, so it refuses to run with `CI` or `ALCHEMY_DEV` set, from a script, a CI job or an agent, or without a terminal. Run it yourself in a terminal. `vp run infra:plan` shows what it would change and needs no confirmation.

## Costs and limits

The kit is built to run on Cloudflare's free plan: Workers, D1, R2 and Cloudflare Access (free for up to 50 people). One app on one account stays inside the free allowances at personal or small-team use. Limits that matter, all set by Cloudflare and liable to change (check https://developers.cloudflare.com/workers/platform/limits/ and the pricing pages before relying on a figure):

- Workers: a daily request allowance and a short CPU time per request on the free plan.
- D1: a daily row read and write allowance, and a database size cap.
- R2: a monthly storage and operation allowance. The retained state-export bucket holds a small JSON file per deploy.
- Access: free up to 50 users; beyond that it is a paid Zero Trust plan.
- Alchemy's state store adds one small Worker and a Durable Object in your account.

Nothing here bills you unless you exceed a free allowance or move to a paid plan; Cloudflare's dashboard shows usage.

## Upgrades and the pinned betas

Alchemy is pinned to an exact beta version because the kit is written against it: 2.0.0-beta.85 (`BASELINE_DEPENDENCY_PINS`, enforced by BL-604 and BL-702). Do not bump them yourself: a newer beta can change what a plan or a deploy does, and the kit's tests were run against the pinned ones. Take a kit release instead. Each release says in the [CHANGELOG](../CHANGELOG.md) whether the pins moved and how to migrate; apps made with Copier take it with `copier update` ([README](../README.md#taking-a-release)).
