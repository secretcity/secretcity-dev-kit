---
name: ship-change
description: Takes a finished change from a branch to a merged pull request (the pull request template, a verified Preview, an independent review by a different model, and a squash merge you do yourself); a production apply or a data migration goes to the person as one release card. Use when asked to ship, open a PR for, or land a change to an app or service. Not for verifying only (use verify-preview), not for deploying (use deploy; the person applies production).
summary: Review, merge and the release card
---

# Ship a change

One pathway for every app: branch, pull request (a merge request on GitLab), Preview, verification, independent review, merge, then production by the person's `vp run infra:apply <code>` ([`docs/delivery.md`](../../docs/delivery.md)). You run everything up to and including the merge: a merge to `main` deploys nothing here. The person sees only the production apply and any data migration, each on one card in plain words with the Preview and screenshots, never code and never a review ask. You never apply, and never review your own work.

`service.yaml` `forge` says which code host the repository is on. The steps name the GitHub CLI; on `forge: gitlab` use the GitLab CLI in its place:

| Step        | `forge: github`                                                      | `forge: gitlab`                         |
| ----------- | -------------------------------------------------------------------- | --------------------------------------- |
| Open        | `gh pr create`                                                       | `glab mr create --draft`                |
| Mark ready  | `gh pr ready <n>`                                                    | `glab mr update <n> --ready`            |
| Check state | `gh pr view <n> --json state`                                        | `glab mr view <n> --output json`        |
| Comment     | `gh pr comment <n> --body-file`                                      | `glab mr note <n> --message "$(cat …)"` |
| Merge       | `gh api -X PUT repos/<o>/<r>/pulls/<n>/merge -f merge_method=squash` | `glab mr merge <n> --squash`            |

## Procedure

1. One branch per change, named `<area>/<slug>` (for example `site/footer-links`). Commit with a message that says why.
2. Run `vp run ready` on the branch. **Done when** it passes with `baseline-check` at 0 errors. Where the code host has no runner for the project, push the branch and run `vp run ready:report` after each push instead, so the merge request carries a `ready` status ([`docs/baseline.md`](../../docs/baseline.md), "A code host with no runner").
3. Push and open the pull request with `gh pr create` and this body. If the change resolves an issue, add `Closes #<n>` and, if you wrote a failing test first, say so under "How". Issues on the code host are the work queue.

   ```
   Before:
   After:
   What: (one line)
   How:
   Depends on #
   ## Apps touched (and their Preview URLs)
   ## Release and migration impact (none, or what the release card will carry)
   ## Verification report: link to the comment
   ```

   Every production step (the `vp run infra:plan` result and `vp run infra:apply <code>`, a remote D1 migration, secrets, Access changes) goes on the release card, not in a review ask. You never run them. Agent comments start with a fixed first line: `## Verification report`, `## UI verification`, `## Blocked`, `## Landed`.

4. Wait for the Preview. Where the repository deploys Previews, each is the stack's `pr-<n>` stage, built by the `PR Preview` workflow, and its URL is in the one `## Preview` comment on the pull request (docs/previews.md; a `Refused` or `Deploy failed` state names the reason); `vp run preview:status` prints the Preview check and URL for the current commit. A failed Preview is a failed change: read its log, fix, push again. Where the repository deploys none, prove the change locally with `vp run dev` and `preview-verify` against the local address, and say so.
5. Load `verify-preview` and run it against each Preview URL. A pull request without a passing report is not ready. When pages changed, a separate visual check (another agent) posts a `## UI verification` comment for the head commit; `Verdict: changes requested`, or no verdict, means the change is not ready.
6. Post the report as one comment starting `## Verification report`, link it in the body, then mark the pull request ready (`gh pr ready`).
7. **Independent review.** A reviewer of a different model from the builder (Sonnet 5.5 for Opus 5.5's work; an adversarial reviewer for identity, Access, secrets, infrastructure, CI or the agent harness) reviews the head commit and posts its verdict for the full 40-character head. It never pushed the commit. A new push voids the review.
8. **Merge it yourself** when every check is green and the verdict for the head commit is a pass: squash-merge (the Merge row above). Then post a `## Landed` comment.
9. **The release card.** When the merged change needs a production apply, or carries a data migration (a remote D1 migration, a state move, a backfill), give the person one card, written for someone who reads no code: the Preview link, light and dark screenshots of each changed page, what changes for people and for the systems it talks to (integration impact), the `vp run infra:plan` result in plain words, and the one command `vp run infra:apply <code>`. A data migration gets its own separate card, with what it changes, how much, and how to roll it back. Bundle any account step only the person can do into the same message, with every value, URL and button inline. Never put a diff on a card.
10. When review asks for changes, check the pull request is still open (`gh pr view <n> --json state`), push to the same branch, verify again and update the report comment. Three failed attempts at one change end it: comment with the error and report, rather than pushing a fourth guess.
11. After the person's apply, update the `## Landed` comment: the command they ran, the production logs you read (`verify-preview`, last step), the follow-ups.

## Done when

- The pull request has the template body, a Preview per touched app, a report with every check passing (plus a current `## UI verification` when pages changed) and an independent review for the head commit.
- You merged it with squash; any production apply or data migration is on one card for the person, in plain words, with no code.
- Nothing was deployed or applied by you.

## Never

- Never push to the branch of a merged pull request; check `gh pr view <n> --json state` first and open a new branch and PR instead.
- Never ask the person to review, approve or merge, and never show them code.
- Never review your own work, or merge without a passing review from a different model for the head commit.
- Never push to `main` directly or force-push it.
- Never deploy, run `vp run infra:apply <code>`, remote migrations or secret commands; they go on the release card.
- Never report a check you did not run, and never skip or disable a test to get green.
- Never put a secret or an Access service-token value in the pull request, a comment or a screenshot.
