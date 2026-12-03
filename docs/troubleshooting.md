# Troubleshooting, costs and upgrades

Start with the symptom. Each entry says what it means and the one thing to do. The deploy itself is described in [first deploy](first-deploy.md) and the state store in [state](state.md).

## The app answers 503

The Worker fails closed. Until `access.teamDomain` in `service.yaml` and the Access audience in `apps/web/deployment.json` are both set, every API request is refused with 503 rather than trusted. Run `vp run deploy`: it asks for your team domain, creates the Access application and writes the audience for you. Then commit `service.yaml` and `apps/web/deployment.json`.

## "Not on the list"

You signed in through Access, but your address is not in the lists the app checks. Add it to `adminEmails` or `memberEmails` under `access` in `service.yaml`, then run `vp run deploy` again so Access and the app both learn of it. Addresses are compared in lower case. [Sign-in and roles](baseline.md#sign-in-and-roles) has the rules.

## A warning about a placeholder resource id (BL-603)

`baseline-check` (part of `vp run ready`) found a database id such as `00000000-0000-4000-8000-000000000001` in `apps/web/deployment.json`. That is the placeholder a fresh copy carries before anything exists. Run `vp run deploy`: it creates the databases and writes their real ids.

## `vp run infra:plan` says the state store is missing or outdated

`infra:plan` never creates or upgrades anything, so on an account without a current Alchemy state store it stops. Run `vp run state:check` to see which (exit code 10 is missing, 11 is outdated, 20 is "cannot tell"; [state](state.md#check-and-bootstrap) lists them), then run `vp run state:bootstrap` yourself and type `yes`. `vp run deploy` never creates the store either.

## A second machine, or a CI job

Nothing to copy. With the same `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, the first `vp run infra:plan` there finds and adopts the existing state store ([state](state.md#the-state-store)).

## The deploy stops without a terminal

By design. `vp run deploy` asks you to type `yes` before every change, and there is no flag that answers for you, so it refuses to run from a script, a CI job or an agent that has no terminal. Run it yourself in a terminal. `vp run infra:plan` shows what it would change and needs no confirmation.

## Costs and limits

The kit is built to run on Cloudflare's free plan: Workers, D1, R2 and Cloudflare Access (free for up to 50 people). One app on one account stays inside the free allowances at personal or small-team use. Limits that matter, all set by Cloudflare and liable to change (check https://developers.cloudflare.com/workers/platform/limits/ and the pricing pages before relying on a figure):

- Workers: a daily request allowance and a short CPU time per request on the free plan.
- D1: a daily row read and write allowance, and a database size cap.
- R2: a monthly storage and operation allowance. The retained state-export bucket holds a small JSON file per deploy.
- Access: free up to 50 users; beyond that it is a paid Zero Trust plan.
- Alchemy's state store adds one small Worker and a Durable Object in your account.

Nothing here bills you unless you exceed a free allowance or move to a paid plan; Cloudflare's dashboard shows usage.

## Upgrades and the pinned betas

Two tools are pinned to exact beta versions because the kit is written against them: Alchemy 2.0.0-beta.85 and `cf` 1.0.0-beta.28 (`BASELINE_DEPENDENCY_PINS` and `BASELINE_CF_PIN`, enforced by BL-604 and BL-702). Do not bump them yourself: a newer beta can change what a plan or a deploy does, and the kit's tests were run against the pinned ones. Take a kit release instead. Each release says in the [CHANGELOG](../CHANGELOG.md) whether the pins moved and how to migrate; apps made with Copier take it with `copier update` ([README](../README.md#taking-a-release)).
