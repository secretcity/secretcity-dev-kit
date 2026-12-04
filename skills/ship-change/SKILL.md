---
name: ship-change
description: Takes a finished change from a branch to a ready pull request with a verified Preview, through the pull request template and the verification report. Use when asked to ship, open a PR for, or hand over a change to an app or service. Not for verifying only (use verify-preview), not for merging or deploying (a person merges and deploys).
summary: Pull request and verified Preview
---

# Ship a change

One pathway for every app: branch, pull request (a merge request on GitLab), Preview, verification, review, merge, production by a person's `vp run infra:apply <code>` ([`docs/delivery.md`](../../docs/delivery.md)). You run the first four. Review and merge are not yours: a person reviews and merges. You never merge, deploy or apply, and never review your own work.

`service.yaml` `forge` says which code host the repository is on. The steps name the GitHub CLI; on `forge: gitlab` use the GitLab CLI in its place:

| Step        | `forge: github`                 | `forge: gitlab`                         |
| ----------- | ------------------------------- | --------------------------------------- |
| Open        | `gh pr create`                  | `glab mr create --draft`                |
| Mark ready  | `gh pr ready <n>`               | `glab mr update <n> --ready`            |
| Check state | `gh pr view <n> --json state`   | `glab mr view <n> --output json`        |
| Comment     | `gh pr comment <n> --body-file` | `glab mr note <n> --message "$(cat …)"` |

## Procedure

1. One branch per change, named `<area>/<slug>` (for example `site/footer-links`). Commit with a message that says why.
2. Run `vp run ready` on the branch. **Done when** it passes with `baseline-check` at 0 errors. Where the code host has no runner for the project, push the branch and run `vp run ready:report` after each push instead, so the merge request carries a `ready` status ([`docs/baseline.md`](../../docs/baseline.md), "A code host with no runner").
3. Push and open the pull request with `gh pr create` and this body. If the change resolves an issue, add `Closes #<n>` and, if you wrote a failing test first, say so under "What and why".

   ```
   Goal:
   Depends on #
   ## What and why
   ## Apps touched (and their Preview URLs)
   ## Operator steps after merge (exact commands), if any
   ## Verification report: link to the comment
   ```

   Put every operator action in the third section as an exact command: Alchemy plan output and `vp run infra:apply <code>`, remote D1 migrations, secrets, Access changes. You never run them. Agent comments start with a fixed first line: `## Verification report`, `## UI verification`, `## Blocked`, `## Landed`.

4. Wait for the Preview. Where the repository deploys Previews, each is the stack's `pr-<n>` stage, built by the `PR Preview` workflow, and its URL is in the one `## Preview` comment on the pull request (docs/previews.md; a `Refused` or `Deploy failed` state names the reason); `vp run preview:status` prints the Preview check and URL for the current commit. A failed Preview is a failed change: read its log, fix, push again. Where the repository deploys none, prove the change locally with `vp run dev` and `preview-verify` against the local address, and say so.
5. Load `verify-preview` and run it against each Preview URL. A pull request without a passing report is not ready. When pages changed, a separate visual check (another agent or a person) posts a `## UI verification` comment for the head commit; `Verdict: changes requested`, or no verdict, means the change is not ready.
6. Post the report as one comment starting `## Verification report`, link it in the body, then mark the pull request ready (`gh pr ready`) and say so in your report to whoever briefed you, with the PR link, each Preview URL, one line on what to look at, and the operator steps. Then stop.
7. When review asks for changes, check the pull request is still open (`gh pr view <n> --json state`), push to the same branch, verify again and update the report comment. Three failed attempts at one change end it: comment with the error and report, rather than pushing a fourth guess.
8. After the merge, run a deploy or apply step only if your orders say you may; otherwise hand over the exact command. After a deploy, post a `## Landed` comment: the commands run, the production logs you read (`verify-preview`, last step), the follow-ups.

## Done when

- The pull request has the template body, a Preview per touched app and a report with every check passing (plus a current `## UI verification` when pages changed), and is marked ready.
- Your report went out once, with links, and the operator steps are exact commands.
- Nothing was merged, deployed, applied or published by you.

## Never

- Never push to the branch of a merged pull request; check `gh pr view <n> --json state` first and open a new branch and PR instead.
- Never merge, push to `main`, or approve your own pull request.
- Never deploy, run `vp run infra:apply <code>`, remote migrations or secret commands; hand over the command.
- Never report a check you did not run.
- Never put a secret or an Access service-token value in the pull request, a comment or a screenshot.
