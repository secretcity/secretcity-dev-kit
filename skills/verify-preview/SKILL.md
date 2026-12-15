---
name: verify-preview
description: Verifies a Worker Preview before review with the CLI suites, a preview-verify run (health, signed-in shell, pages, console, requests, contrast, light and dark screenshots), a look at the screenshots against the design system, and the verification report comment. Use when a Preview URL exists for a change and you must prove it works. Not for opening the pull request (use ship-change) and not for local development checks (use vp run ready).
summary: Prove a Preview works
---

# Verify a Preview

The report is what lets the independent reviewer, and the person's release card, trust the Preview without redoing your work. Policy: [`docs/delivery.md`](../../docs/delivery.md). The tool: [`packages/preview-verify/README.md`](../../packages/preview-verify/README.md).

## Procedure

Where the repository deploys Previews, the `PR Preview` workflow already ran `preview-verify` with the service token and linked its report as the artifact `preview-verify-pr-<n>` in the one `## Preview` comment (docs/previews.md). Take the URL from that comment; run step 5 yourself for the pages you changed, and cite the workflow's result rather than repeating its generic checks. That comment is not the `## Verification report`; you still post that.

1. **CLI suites.** `vp run ready` is green (CI runs it too). `vp run baseline:check` shows 0 errors for each touched app. When the change touches an Alchemy stack, run `vp run infra:plan` and keep the output; never apply it.
2. **Credentials.** `preview-verify` signs in with the `preview-verifier` Access service token, read from the environment: `PREVIEW_VERIFIER_CLIENT_ID` and `PREVIEW_VERIFIER_CLIENT_SECRET`, supplied by the person (in `.env`, the environment or their secret manager). The app maps the token to its seeded preview user only in the Preview environment. Never print, log or paste the values.
3. **Confirm the Preview's Durable Objects are its own, and stay read-only until then.** Previews once bound to production's Durable Object namespaces, so a write could change production data. Before any interaction that writes (a form, a POST, a mutation tool), audit through the Workers API (find the commands with `cf cli search`): read the Preview's deployment and the account's Durable Object namespaces, and confirm each of the app's classes has a namespace named for the Preview slug (`<worker>_<branch>_<Class>`, not `<worker>_<Class>`). Until the namespaces are confirmed, run read-only checks (GET pages, screenshots) and write nothing. A class with no slug namespace fails the Preview; report it and send the fix to `ship-change` (BL-707, `ownDurableObject`).
4. **Repeat the original report.** When the change fixes a reported bug, run its reproduction (the red test's steps or the reporter's steps) against the Preview and record the result beside the old one: the same input that failed now passes. A Preview that passes every generic check but still shows the reported behaviour has failed.
5. **Run it** with the pages the change touches (add `/` and `/profile` when the shell changed), and any route you added:

   ```sh
   PREVIEW_URL=<preview url> vp run preview:verify --pages /,/profile,<changed paths> --out <report folder>
   ```

   Exit code 0 means every check passed. Fix what fails and run again; a failing check goes in the report with its cause only when you could not fix it.

6. **Count operations per request** before review. Exercise each changed route locally and read the request's D1 and KV operations from the local explorer observability API. Compare them with production limits: D1 under 1,000 queries per request, KV under 1,000 operations per request, and no write to the same KV key within 1 second of the last. A route over a limit is a defect: fix it (batch queries, cache, debounce the write) and count again; put the counts for each changed route in the report.
7. **Separate visual check.** When pages changed (`uiAffected`), hand the work to a separate visual check (another agent or a person) with the Preview URL, the pull request number and the page list. It checks every screenshot against [`docs/design-system.md`](../../docs/design-system.md) (light and dark, 1280 and 390 px) and posts a separate `## UI verification` comment whose `Verdict:` line is `approved`, `approved with notes` or `changes requested`. The automated audit finds contrast; only a viewer sees layout.
8. **Report.** Take `report.md` (it starts with `## Verification report`), fill its "Looked at" section with the pages checked and what the visual check found (link its comment), and add the original-report result from step 4 and anything you could not verify: data states the Preview lacks, flows behind approval, a feature needing a service the Preview cannot reach. Attach the full command output (a collapsed block or a file link), not only the summary, so anyone can audit what ran. Post it as one pull request comment (a merge request note on `forge: gitlab`; `ship-change` lists the commands).
9. **Link the `## UI verification` comment** in your report; its screenshots are on the `ui-verification` branch.
10. Re-run steps 1 to 8 after every push that changes the Preview and update the same comments. The `## UI verification` comment names the head sha it covers. Freshness is judged by the comment's last edit against the head commit's time, so edit the comment after every push; one older than the head commit is stale.
11. **After the deploy**, read the production logs yourself: `cf observability telemetry query` (find the exact form with `cf cli search`) over the deploy window, for errors, exceptions and failed requests on the changed routes. Report what you found in the `## Landed` comment ([`ship-change`](../ship-change/SKILL.md)); do not ask a person to read logs for you.

## Done when

- `preview-verify` exited 0 for every touched app's Preview, and `report.md` is posted with its "Looked at" section written.
- When the change fixes a reported bug, the original reproduction passes on the Preview and the report shows before and after.
- The Preview's Durable Object namespaces were confirmed to contain the preview slug before any write.
- D1 and KV operation counts per changed route are in the report, all under the limits.
- When pages changed, a `## UI verification` comment for the current head sha exists, with its screenshots on the `ui-verification` branch.
- After the deploy, the production logs were read and the result recorded.

## Never

- Never post a report from a run that failed, or edit a result by hand.
- Never lower a check or skip a page to make a run pass; report the page and the reason.
- Never write through a Preview before its Durable Object namespaces are confirmed to be its own.
- Never use a person's session or a real person's data for verification; the service token and the preview user are the way in.
- Never log, echo or write the service token to the report, the pull request or the screenshots.
