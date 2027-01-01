# Pull request Previews

<!-- summary: How Previews are built and removed -->

Every pull request from a branch of this repository gets its own Preview: a whole Alchemy stage named `pr-<number>`, deployed by CI into a **separate preview Cloudflare account**, checked with `preview-verify`, linked on the pull request, and destroyed when the pull request closes. The design is [`design/pr-previews.md`](design/pr-previews.md); the decision behind it is [record 0003](../decisions/0003-alchemy-owns-the-app.md), sections 5 and 6.

Until a person has done the one-time setup below, the workflow does nothing: with `PREVIEW_CLOUDFLARE_ACCOUNT_ID` unset, its jobs are skipped and the pull request stays green. Prove pages locally with `vp run dev` and `preview-verify` until then.

## What CI holds, and what it cannot do

CI holds two secrets, both for the preview account only, and no production credential of any kind.

| Name                             | Kind                             | What it is                                                       |
| -------------------------------- | -------------------------------- | ---------------------------------------------------------------- |
| `PREVIEW_CLOUDFLARE_API_TOKEN`   | secret, environment `pr-preview` | the CI token (below)                                             |
| `PREVIEW_VERIFIER_CLIENT_SECRET` | secret, environment `pr-preview` | the client secret of the `preview-verifier` Access service token |

The token is mapped to `CLOUDFLARE_API_TOKEN` only inside the environment of the Alchemy process that `tooling/kit/pr-preview.mjs` starts. The secret names deliberately do not start with `CLOUDFLARE_`, so no other tool picks them up by accident.

### The CI token

- **Name:** `pr-previews-ci-<repository>` (for example `pr-previews-ci-my-app`).
- **Kind:** an **Account API token**, owned by the preview account, not by a user (so it survives that person leaving).
- **Lifetime:** 90 days. A person replaces it before it expires; from 14 days before, every run warns and the Preview comment says when.
- **Permissions, exactly these four and no others:** Workers Scripts Edit, D1 Edit, Account Settings Read, Secrets Store Read.
- **Resources:** the preview account only.

With these four, an app that declares a KV namespace, an R2 bucket or a Queue gets no Preview: the deploy fails part way and says which permission was refused. Widening the token is a new decision record, never a change in the workflow.

The token cannot change Access, DNS or R2, and cannot reach production. **Residual risk, recorded in record 0003:** Workers Scripts Edit can overwrite any Worker in the preview account, including the state store Worker, which has an Access bypass. Anyone who can push a branch can change this workflow. The guards stop mistakes; the account boundary stops abuse, which is why the preview account holds nothing of value.

## One-time setup (a person does all of it)

1. **Create the preview account** in Cloudflare, separate from production. Turn Zero Trust on and choose its `workers.dev` subdomain.
2. **Create the state store there.** In the preview account, with that account's own credentials: `vp run state:bootstrap`. CI never creates or upgrades a store; a missing or outdated one stops a run with `STATE_STORE_NOT_CURRENT`.
3. **Create one Access application** in the preview account: self-hosted, destination `all_workers`. Its policies admit the people who review Previews, and the `preview-verifier` service token (Service Auth). Add a Worker-level bypass for `alchemy-state-store` (record 0003, section 6).
4. **Create the CI token** as above, and the `preview-verifier` service token. Keep both in your secret store.
5. **Create the GitHub environment `pr-preview`** (Settings, Environments): no required reviewers, no branch rule. Put the two secrets in it.
6. **Set repository variables** (Settings, Secrets and variables, Actions, Variables). They are repository variables, not the environment's, because a job's `if` is evaluated before its environment is chosen.

   | Variable                           | Value                                                                             |
   | ---------------------------------- | --------------------------------------------------------------------------------- |
   | `PREVIEW_CLOUDFLARE_ACCOUNT_ID`    | the preview account id: 32 lowercase hexadecimal characters                       |
   | `PREVIEW_ACCESS_TEAM_DOMAIN`       | `<team>.cloudflareaccess.com`                                                     |
   | `PREVIEW_ACCESS_AUD`               | the `all_workers` application's audience tag: 64 lowercase hexadecimal characters |
   | `PREVIEW_VERIFIER_CLIENT_ID`       | the service token's client id                                                     |
   | `PRODUCTION_CLOUDFLARE_ACCOUNT_ID` | optional: the production account id, so a preview id equal to it is refused       |

7. **Leave "Send secrets to workflows from fork pull requests" off** (private repositories). It is GitHub's default.

A Preview always uses the preview account's default state store (`alchemy-state-store`), whatever `service.yaml` `alchemy.stateStore` names for production: `alchemy.run.ts` leaves the store's `workerName` and `domain` out of a Preview run. Before it deploys anything, the plan step reads the store the loaded stack actually chose, and a stack that chose any other (a production `workerName` or `domain`, a local backend, or no report at all) stops the run with `STATE_STORE_NOT_PREVIEW_DEFAULT`.

If `PREVIEW_ACCESS_AUD` or `PREVIEW_ACCESS_TEAM_DOMAIN` is empty, the Preview still deploys but the Worker refuses every API request and `preview-verify` fails: sign-in stays closed.

## What happens on a pull request

| Event                                                                                | What runs                                                                                                                                                                                                   |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| opened, pushed to, reopened                                                          | `Deploy Preview`: guards, the plan check (refuses any name that does not carry `pr-<n>` as a whole segment), `alchemy deploy --stage pr-<n> --yes`, then `preview-verify`; one comment is created or edited |
| closed (merged or not)                                                               | `Remove Preview` checks the saved resources before `alchemy destroy --stage pr-<n> --yes`, then reads state again                                                                                           |
| from a fork, or written by Dependabot (author id 49699333, on deploy and on removal) | skipped; no secret is read                                                                                                                                                                                  |

The comment's states are Ready, Verify failed, Deploy failed, Refused, Removed and Remove failed. It is found by its marker on the second line and by its author (`github-actions[bot]`). The `verify-preview` skill's `## Verification report` stays a separate comment.

When a pull request closes, an absent stage needs no action. For an existing stage the
kit checks its owner and plans removal from the saved resources. It requires the default
Preview store, the expected stack and stage, and a matching account and physical name for
each resource. Missing outputs alone can follow an interrupted deploy. Incomplete IDs,
unsettled resources, unverified queue links or a retained resource stop removal. If the
check fails, the job keeps the state for recovery. Have the account owner check the saved
rows against the actual resources before retrying. A change to the app's latest
declarations cannot fix a mismatch in a saved row.

### What the guards refuse

The script prints one line, `REFUSED <CODE>: <sentence>`, and exits 3 before any Alchemy process starts. The codes are in the design note; the common ones:

| Code                                                                          | Meaning, and what to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `FORK`, `WRONG_TRIGGER`, `WRONG_ACTION`                                       | not a same-repository pull request event; nothing to do                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `ACCOUNT_VARIABLE_EMPTY`, `ACCOUNT_VARIABLE_INVALID`, `ACCOUNT_IS_PRODUCTION` | fix the repository variable                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `TOKEN_NOT_ACTIVE`                                                            | the token expired or was revoked: replace it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `TOKEN_ACCOUNT_MISMATCH`                                                      | the token reaches another account or more than one: make a new one scoped to the preview account only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `STATE_STORE_NOT_CURRENT`                                                     | run `vp run state:bootstrap` in the preview account                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `STAGE_OWNED_ELSEWHERE`                                                       | the stage belongs to another repository or was made by hand; remove it by hand                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `PLAN_TOUCHES_OTHER_NAMES`                                                    | the plan holds a resource type a Preview may not plan, a row with no name, a name without `pr-<n>`, or a prop that reaches beyond the stage (a D1 `clone`, an R2 `domains`, a Worker `domain` or `routes`); name resources with `context.name("<base>")` (a production resource keeps its current name). Worker and D1 are the types a Preview can deploy today; R2, KV and Queue pass this check but also need a wider token than record 0003 grants, which needs a new decision record, so until then that deploy fails part way and the run log names the permission Cloudflare refused |
| `STATE_STORE_NOT_PREVIEW_DEFAULT`                                             | the stack chose a state store other than the preview account's default; leave `service.yaml` alone, the stack ignores it in a Preview                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

### Run it without a deploy

`vp run pr-preview -- deploy --dry-run` (and `teardown`) runs every guard on the same inputs and prints the commands it would run, names of variables only. Cloudflare is answered from `tooling/kit/fixtures/pr-preview/cloudflare-ok.json`, and a run under `act` can never deploy. With Docker and `act` installed, from the repository root:

```sh
act pull_request -W .github/workflows/pr-preview.yml -e tooling/kit/fixtures/pr-preview/github-opened.json \
  --var PREVIEW_CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef -s PREVIEW_CLOUDFLARE_API_TOKEN=dry-run-not-a-token
```

Expect `deploy` and `comment` to succeed and print `DRY RUN` lines. Use `github-closed-merged.json` for `teardown`, and `github-fork.json` to see both jobs skipped.

## Replacing the token, and recovery

Make a new token with the same name and permissions, put it in the environment's secret `PREVIEW_CLOUDFLARE_API_TOKEN`, then revoke the old one. Closes that happened while the token was dead left stages behind. Re-run only the failed runs whose failed job is "Remove Preview". Do not re-run a failed "Deploy Preview" of a pull request that has since closed: the stored event still says the pull request is open, so the re-run would create the stage again, and no close event will ever remove it. This lists the failed runs with their failed jobs, so you can pick the removals:

```fish
gh run list -R <owner>/<repository> --workflow "PR Preview" --status failure --limit 20 --json databaseId -q '.[].databaseId' | while read id; gh run view $id -R <owner>/<repository> --json jobs -q '.jobs[] | select(.conclusion == "failure") | "'$id' " + .name'; end
gh run rerun <run id> -R <owner>/<repository> --failed
```

Re-run the ids whose line ends in `Remove Preview`.

Re-running a failed "Remove Preview" of a pull request that was reopened since removes its live Preview; the next push to that pull request brings it back.

If a pull request changes `service.yaml` `id` while it is open, its close removes `<new id>-pr-<n>` (the closed head's own id) and leaves `<old id>-pr-<n>`, its Worker and its D1 database, behind; nothing notices. Remove those by hand in the preview account's dashboard or with the `cf` CLI, as the person who owns that account.

A stage left after a missed close shows in the preview account's Workers list as `<id>-pr-<n>`.

## GitLab

On a GitLab project the same script runs in two jobs of `.gitlab-ci.yml`: `preview:deploy` for merge requests from this project, and `preview:teardown`, which GitLab starts as the environment's `on_stop` job. The Preview's address shows on the merge request as "View app" (no note and no API token). Set `PREVIEW_CLOUDFLARE_API_TOKEN` and `PREVIEW_VERIFIER_CLIENT_SECRET` as CI/CD variables that are masked and hidden, with the environment scope `preview/*`; they cannot be protected, because merge request branches are not protected branches. Set the repository variables above as ordinary CI/CD variables.

One difference from GitHub: GitLab applies a CI/CD variable to the whole job, so the token is in the environment of every command in `preview:deploy` and `preview:teardown` (`apt-get`, `pnpm install` with its dependency lifecycle scripts, and the verifier, which also holds its client secret). The GitHub workflow keeps the token to one step. The account boundary contains it, since the token reaches only the preview account, and the job image is pinned by digest in `.gitlab-ci.yml`.

GitLab's documentation says it stops an environment "when the associated branch is deleted or merged" ([environments](https://docs.gitlab.com/ci/environments/), read on 4 Dec 2026). It does not say a merge request that is closed without merging stops it. `auto_stop_in: 14 days` is the backstop, and you can start `preview:teardown` by hand from the merge request. A project with `READY_RUNS_LOCALLY=true` has no pipelines and so no Previews.
