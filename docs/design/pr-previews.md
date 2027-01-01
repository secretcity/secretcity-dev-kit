# Design note: pull request Previews

Every pull request from a branch of the repository gets its own Preview: a full Alchemy stage named `pr-<n>`, deployed by CI into a separate preview Cloudflare account, verified with `preview-verify`, linked on the pull request, and destroyed when the pull request closes. This note is the contract the work is built and reviewed against. It writes no code.

Sources it answers to:

- the 2.0 plan, Previews item (to be committed as `docs/roadmap/2.0.md` with the design records);
- decision record 0003, "Alchemy owns the app", sections 2, 5 and 6. At the time of writing that record is a draft on the branch `docs/kit-2-design-records` and not pushed. Its answer for sign-in (one Access application a person creates once for every Worker in the preview account, with the audience and team domain read by the stage as plain values) is the one this note builds on. If the merged record differs, this note changes to match it, not the other way round.
- the brief this note was written from ("brief" in the oracle), which names the cases in "Must refuse";
- Alchemy 2.0.0-beta.85 as pinned in `pnpm-workspace.yaml`, read in `node_modules/alchemy/src` (`Cli/commands/deploy.ts`, `Cli/commands/flags.ts`, `State/Provisioning.ts`, `PhysicalName.ts`) and `node_modules/@alchemy.run/cloudflare/src/Auth/AuthProvider.ts`.

Cloudflare's Worker Previews (`preview: { of }`) is a private beta. This design does not use it: each `pr-<n>` is a whole stage with its own Worker and databases.

## Interface

**Frozen.** Once this note is the first commit on `ci/pr-previews`, everything in this section is the interface other work may rely on: the names, the inputs, the outputs, the error codes. Changing any of it needs a new commit to this note that says what changed and why, reviewed like code.

### What the person sets up once (prerequisites, not built here)

| Thing                                               | Where                                                                                                                                                  | Kind                                    | Value                                                                                                                                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Preview account                                     | Cloudflare                                                                                                                                             | account                                 | separate from production; Zero Trust on; workers.dev subdomain chosen                                                                                                                      |
| State store                                         | preview account                                                                                                                                        | `vp run state:bootstrap`, run by person | the default store Worker `alchemy-state-store` on workers.dev                                                                                                                              |
| Access application                                  | preview account                                                                                                                                        | made by a person                        | one self-hosted application, destination `all_workers`; policy admits the reviewers and the `preview-verifier` service token (Service Auth); Worker-level bypass for `alchemy-state-store` |
| CI token                                            | preview account, **Account API token** (owned by the account, not by a user)                                                                           | made by a person                        | name `pr-previews-ci-<repository>`; 90 days; exactly Workers Scripts Edit, D1 Edit, Account Settings Read, Secrets Store Read; resources: the preview account only                         |
| GitHub environment `pr-preview`                     | repository settings                                                                                                                                    | environment                             | no required reviewers, no branch rule (see "Must refuse" for why forks are still kept out)                                                                                                 |
| `PREVIEW_CLOUDFLARE_API_TOKEN`                      | environment `pr-preview`                                                                                                                               | **secret**                              | the CI token                                                                                                                                                                               |
| `PREVIEW_VERIFIER_CLIENT_SECRET`                    | environment `pr-preview`                                                                                                                               | **secret**                              | the `preview-verifier` service token's client secret                                                                                                                                       |
| `PREVIEW_CLOUDFLARE_ACCOUNT_ID`                     | **repository** variables (not the environment's: a job's `if` is evaluated before its environment is selected, so it cannot see environment variables) | variable                                | the preview account id, 32 lowercase hex. Empty or unset: the workflow does not run its jobs                                                                                               |
| `PREVIEW_ACCESS_TEAM_DOMAIN`                        | same                                                                                                                                                   | variable                                | the preview account's team domain, `<team>.cloudflareaccess.com`                                                                                                                           |
| `PREVIEW_ACCESS_AUD`                                | same                                                                                                                                                   | variable                                | the `all_workers` application's audience tag, 64 lowercase hex                                                                                                                             |
| `PREVIEW_VERIFIER_CLIENT_ID`                        | same                                                                                                                                                   | variable                                | the service token's client id (the Worker already binds it as plain text, `PREVIEW_AGENT_CLIENT_ID`)                                                                                       |
| `PRODUCTION_CLOUDFLARE_ACCOUNT_ID`                  | same, optional                                                                                                                                         | variable                                | the production account id; when set, a preview account id equal to it is refused                                                                                                           |
| "Send secrets to workflows from fork pull requests" | repository settings (private repositories only)                                                                                                        | setting                                 | stays **off** (GitHub's default)                                                                                                                                                           |

The secret names deliberately do not start with `CLOUDFLARE_`: no tool picks them up from the job's environment by accident. Only `tooling/kit/pr-preview.mjs` maps the token to `CLOUDFLARE_API_TOKEN`, and only in the environment of the Alchemy process it starts.

### The GitHub workflow

File `.github/workflows/pr-preview.yml`, `name: PR Preview`.

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, closed]
permissions: {}
concurrency:
  group: pr-preview-${{ github.event.pull_request.number }}
  cancel-in-progress: false
```

| Job        | Display name         | Runs when                                                                                                                                                                                                                                                                                         | Environment  | Permissions                              | Holds the Cloudflare token |
| ---------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------- | -------------------------- |
| `deploy`   | Deploy Preview       | `github.event.action != 'closed'` and `github.event.pull_request.head.repo.full_name == github.repository` and `vars.PREVIEW_CLOUDFLARE_ACCOUNT_ID != ''` and `github.event.pull_request.user.id != 49699333` (Dependabot's account id, on the pull request's author, never the triggering actor) | `pr-preview` | `contents: read`                         | yes, one step only         |
| `teardown` | Remove Preview       | `github.event.action == 'closed'` and the same repository, variable and author conditions                                                                                                                                                                                                         | `pr-preview` | `contents: read`                         | yes, one step only         |
| `comment`  | Post Preview comment | `always()` and `deploy` or `teardown` did not skip                                                                                                                                                                                                                                                | none         | `contents: read`, `pull-requests: write` | no                         |

Steps of `deploy`, in order (step ids are part of the interface because the `comment` job reads them):

1. Check out `github.event.pull_request.head.sha` with `persist-credentials: false`. The Preview shows the branch head, not GitHub's merge ref (which does not exist while the pull request has a conflict).
2. Set up Node.js and pnpm (pinned by commit SHA, as in `ci.yml`); `pnpm install --frozen-lockfile`.
3. `id: stage`, **Deploy stage**: `pnpm exec vp run pr-preview -- deploy`. Its `env:` is the only place `secrets.PREVIEW_CLOUDFLARE_API_TOKEN` appears, plus the four variables.
4. `id: verify`, **Verify Preview**: `pnpm exec vp -C apps/web run preview:verify -- --out "$RUNNER_TEMP/preview-verify" --json`, with `PREVIEW_URL` from `steps.stage.outputs.url`, `PREVIEW_VERIFIER_CLIENT_ID` (variable), `PREVIEW_VERIFIER_CLIENT_SECRET` (secret) and `CHROME_PATH=/usr/bin/google-chrome`. No Cloudflare token in this step. Skipped in dry-run mode.
5. Upload `$RUNNER_TEMP/preview-verify` as the artifact `preview-verify-pr-<n>` (`if: always()`).

Job outputs of `deploy`: `url` (the validated Preview URL, or empty), `verify` (`passed`, `failed` or `not-run`), `stopped-at` (an error code from the table below, or empty), `token-expires` (ISO date when the token expires within 14 days, else empty), `dry-run` (`true` or `false`).

`teardown` has steps 1, 2 and `id: stage`, **Remove stage**: `pnpm exec vp run pr-preview -- teardown`. Outputs: `removed` (`yes`, `nothing` or `no`), `stopped-at`, `token-expires`, `dry-run`.

`comment` checks out the head SHA (credentials not persisted), sets up Node.js, and runs `node tooling/kit/pr-preview-comment.mjs` with `GH_TOKEN: ${{ github.token }}` and the needed job outputs and results in `env:`. It installs nothing.

### The script and its pure functions

`vp run pr-preview -- <deploy|teardown> [--dry-run]` runs `node tooling/kit/pr-preview.mjs`. It reads everything from the environment and the event payload; it takes no stage, number, account or URL on its command line, and there is no flag that skips a guard.

Exit codes: `0` done (including "nothing to remove"), `1` a step failed after every guard passed, `2` usage, `3` refused by a guard. A refusal prints one line, `REFUSED <CODE>: <plain sentence>`, and writes `stopped-at=<CODE>` to `$GITHUB_OUTPUT` (or the GitLab dotenv file) before exiting.

Pure, side-effect-free functions in `tooling/kit/preview-stage.mjs`. Five of them (`PREVIEW_STAGE_PATTERN`, `MAX_PULL_REQUEST_NUMBER`, `isPreviewStage`, `previewStageName`, `previewWorkerName`) already exist in `packages/app-worker/src/stack-stage.mjs`, where the Alchemy stack that is merged imports them from (they travel with every app), and `preview-stage.mjs` re-exports them. Those five throw a plain `Error`, not a `PreviewGuardError`: `readPullRequestContext` turns a failed `previewStageName` into `EVENT_NUMBER_INVALID`, and the guards turn a failed `previewWorkerName` into `WORKER_NAME_TOO_LONG`. The rest are new here (JSDoc-typed, with a `.d.mts` beside the file):

```ts
/** Thrown by every guard. `code` is one of the codes below; `message` is one plain sentence. */
export class PreviewGuardError extends Error {
  readonly code: PreviewRefusal;
}

/** The pattern every preview stage matches. No flags: not case-insensitive, not multiline, not global. */
export const PREVIEW_STAGE_PATTERN: RegExp; // /^pr-[1-9][0-9]{0,8}$/

/** Largest pull request number accepted (nine digits). */
export const MAX_PULL_REQUEST_NUMBER = 999_999_999;

/** `pr-<n>` for a number taken from the event payload. Throws a plain Error unless
 *  `Number.isSafeInteger(n) && 1 <= n <= MAX_PULL_REQUEST_NUMBER`. Strings are refused.
 *  (readPullRequestContext reports this as EVENT_NUMBER_INVALID.) */
export function previewStageName(n: number): `pr-${number}`;

/** True only for a string of at most 12 characters that matches PREVIEW_STAGE_PATTERN exactly.
 *  Never trims, normalises (NFC/NFKC) or lower-cases its input. */
export function isPreviewStage(stage: unknown): stage is `pr-${number}`;

/** The Worker's name in a preview stage: `${stackId}-${stage}`. Throws a plain Error past 63
 *  characters (the limit of a DNS label, so `<name>.<subdomain>.workers.dev` stays valid).
 *  (The guards report this as WORKER_NAME_TOO_LONG.) */
export function previewWorkerName(stackId: string, stage: string): string;

/** The owner marker a preview stage records: `github:<repository id>#<n>` or `gitlab:<project id>!<iid>`. */
export function ownerMarker(forge: "github" | "gitlab", repositoryId: number, n: number): string;

/** The pull request context, read only from the forge's own payload and variables.
 *  github: GITHUB_EVENT_NAME, GITHUB_EVENT_PATH's JSON, GITHUB_REPOSITORY_ID.
 *  gitlab: CI_PIPELINE_SOURCE, CI_MERGE_REQUEST_IID, CI_PROJECT_ID, CI_MERGE_REQUEST_SOURCE_PROJECT_ID,
 *  CI_ENVIRONMENT_ACTION. Never a branch name, ref name, title or description. */
export function readPullRequestContext(
  forge: "github" | "gitlab",
  input: { env: Record<string, string | undefined>; event?: unknown },
): {
  forge: "github" | "gitlab";
  number: number;
  stage: `pr-${number}`;
  owner: string;
  action: "deploy" | "teardown";
  headSha: string;
};

/** The URL the Preview answers on, from the stage's `url` output: exactly
 *  `https://<previewWorkerName(stackId, stage)>.<label>.workers.dev` with an optional trailing `/`.
 *  Returns the URL without the slash, or throws PREVIEW_URL_INVALID. */
export function validatePreviewUrl(url: unknown, input: { stackId: string; stage: string }): string;

/** The resource types a Preview may plan, and the props that carry a name (record 0003, section 5).
 *  Types: `Cloudflare.Worker`, `Cloudflare.D1Database`, `Cloudflare.R2.Bucket`,
 *  `Cloudflare.KV.Namespace`, `Cloudflare.Queues.Queue`, `Cloudflare.Queues.Consumer` (the strings
 *  Alchemy 2.0.0-beta.85 reports; a Worker's assets, versions and bindings are inside the Worker's
 *  own row). Name props: `name`, `title` (a KV namespace's name), `scriptName`, `workerName`,
 *  `databaseName`, `bucketName`, `workflowName`, `queueName`, `deadLetterQueue`. */
export const PREVIEW_PLAN_TYPES: readonly string[];
export const PREVIEW_NAME_PROPS: readonly string[];

/** An allowlist, not a name filter. `rows` are the plan document's resources. Returns `""` or one
 *  sentence naming the first problem; the caller throws PLAN_TOUCHES_OTHER_NAMES. Refused: a row
 *  that adopts; a row whose type is not in PREVIEW_PLAN_TYPES (account singletons such as Workers
 *  Subdomain and AccountSetting, DNS, routes, custom domains, Access, tokens, anything unknown), naming
 *  the type; a row of an allowed type with any name prop (in `props` or `prior.props`) that lacks the
 *  stage as a whole segment; a row of an allowed type with no name prop at all (its message says
 *  to use `context.name("<base>")`). Why nameless is refused: Alchemy beta.85's default physical name
 *  is `<stack>-<id>-<stage>-<8 hash><16 suffix>`; past the type's limit (Worker 54, R2 bucket and queue 63,
 *  D1 and KV 64) the prefix is cut from the right and the stage goes first. Sources:
 *  `alchemy/src/PhysicalName.ts:68` (prefix) and `:77-91` (truncation); limits in
 *  `@alchemy.run/cloudflare/src/Workers/WorkerName.ts:10`, `R2/Bucket.ts:718`, `Queues/Queue.ts:478`;
 *  `D1/Database.ts:684` and `KV/Namespace.ts:281` take the 64 default. */
export function planNamesProblem(rows: unknown, stage: string): string;

/** The store the loaded stack chose (`stackSettings.chosenStateStore`): "" when it is the preview
 *  account's default (Cloudflare backend, no workerName or the default's, no domain), else one sentence.
 *  The plan step refuses with exit 4, which the script reports as STATE_STORE_NOT_PREVIEW_DEFAULT. */
export function chosenStoreProblem(chosen: unknown): string;

/** The deploy guard. Throws PreviewGuardError, else returns what to run. `tokenExpires` is the date
 *  (YYYY-MM-DD) when the token expires within 14 days, else "" (added to the returned object; the
 *  other two fields are as first written). `guardTeardown` returns it too. */
export function guardDeploy(input: GuardInput): { stage: `pr-${number}`; childEnv: Record<string, string>; tokenExpires: string };

/** The teardown guard. Throws PreviewGuardError, else returns what to run. */
export function guardTeardown(
  input: GuardInput,
): { action: "destroy"; stage: `pr-${number}`; childEnv: Record<string, string> } | { action: "nothing"; reason: string };

interface GuardInput {
  stage: unknown; // the stage the caller is about to pass to Alchemy
  stackId: string; // service.yaml `id`; the guards check previewWorkerName(stackId, stage) (WORKER_NAME_TOO_LONG)
  context: ReturnType<typeof readPullRequestContext>;
  variables: {
    previewAccountId: string | undefined;
    productionAccountId: string | undefined;
    accessTeamDomain: string | undefined;
    accessAud: string | undefined;
    verifierClientId: string | undefined;
  };
  token: string | undefined; // the value of PREVIEW_CLOUDFLARE_API_TOKEN; never printed
  tokenCheck: {
    verify: { httpStatus: number; success: boolean; status?: string; expiresOn?: string };
    accounts: { httpStatus: number; success: boolean; ids: string[] };
  };
  store: "current" | "missing" | "outdated" | "unknown"; // checkStateStore(...).store
  stateBackend: "cloudflare" | "local";
  stateStore: { backend: string; workerName?: string; domain?: string }; // the store this run will use: always the default; refused otherwise (STATE_STORE_NOT_PREVIEW_DEFAULT)
  stageState: { exists: false } | { exists: true; outputs: Record<string, unknown> | undefined } | { unreadable: true };
  ambientEnv: Record<string, string | undefined>; // the job's environment, to catch steering variables
  now: Date;
}
```

The script gathers `tokenCheck`, `store` and `stageState` through injected functions (`fetch`, a spawn function, a clock), so the guards are tested without a network. The Cloudflare reads it makes are `GET /accounts/{PREVIEW_CLOUDFLARE_ACCOUNT_ID}/tokens/verify`, `GET /accounts` and the store read of `checkStateStore` (merged in `tooling/kit/state-store.mjs`; this package uses its `store` verdict only, because the CI token cannot read R2 and the export bucket check would say "cannot tell"; it then calls `confirmStoreCurrent` for the token `alchemyInvocation` demands before any `--yes`).

`stageState` comes from two reads through `alchemyInvocation("read", ...)`: `alchemy state read <stack>/<stage> --recursive`, run through the merged `stateReadOutcome` (`deploy-steps.mjs`; `empty` is `{ exists: false }`, a `problem` is `{ unreadable: true }`), and, when the stage exists, `<stack>/<stage>/output` for the outputs (empty: `outputs: undefined`).

The guards run in phases so that nothing is read before what it needs has passed: `checkPreviewInputs(input, "precheck" | "token" | "store" | "state")` runs them cumulatively, and the script calls it after each read (stage and variables, then Cloudflare's answers about the token, then the store, then the stage's state). `guardDeploy` and `guardTeardown` run all four. `buildChildEnv(input)` is exported for the script's state reads, which need the token before the final guard returns.

The commands the script starts are built only by the merged `alchemyInvocation` in `tooling/kit/state-store.mjs`, which already refuses every flag but `--stage` and `--yes`, strips every `ALCHEMY_*` variable and sets `CI=true`. This package adds one kind to it, `destroy` (`alchemy destroy --stage <stage> --yes`, with the same store token as `deploy`), because the merged function has `plan`, `read` and `deploy` only. The deploy plan step is `node tooling/kit/pr-preview-plan.mjs <stage>` (a fifth command, started the same way, no shell): it plans the stage in process with the merged `makeEngine`, prints one line per row, and applies `planNamesProblem` (record 0003, section 5: "the guard refuses a Preview plan that touches any Worker or resource whose physical name does not contain the stage as such a segment"). It refuses with `PLAN_TOUCHES_OTHER_NAMES` before `alchemy deploy` runs. It replaces the printed `alchemy plan` that the first draft of this note listed.

`childEnv` is the whole environment of every process the script starts: the job's environment **minus** every `CLOUDFLARE_*`, `ALCHEMY_*` and `BASELINE_CHECK_*` variable, **plus** `CI=true`, `CLOUDFLARE_API_TOKEN` (the token), `CLOUDFLARE_ACCOUNT_ID` (the verified preview account id), `KIT_PREVIEW_OWNER`, `PREVIEW_ACCESS_TEAM_DOMAIN`, `PREVIEW_ACCESS_AUD` and `PREVIEW_VERIFIER_CLIENT_ID`. Alchemy is started with an argument array (`vp exec alchemy <deploy|destroy|state read> ...`), never through a shell. The values of `PREVIEW_ACCESS_*` and `PREVIEW_VERIFIER_CLIENT_ID` are checked as they are, untrimmed, although the merged stack trims what it reads (`previewSignInFrom`): a value with white space is refused, not repaired.

Error codes (`PreviewRefusal`): `NOT_IN_CI`, `WRONG_TRIGGER`, `WRONG_ACTION`, `FORK`, `EVENT_NUMBER_INVALID`, `STAGE_NOT_PREVIEW`, `STAGE_NUMBER_MISMATCH`, `WORKER_NAME_TOO_LONG`, `ACCOUNT_VARIABLE_EMPTY`, `ACCOUNT_VARIABLE_INVALID`, `ACCOUNT_IS_PRODUCTION`, `ACCOUNT_STEERED`, `TOKEN_MISSING`, `TOKEN_NOT_ACTIVE`, `TOKEN_ACCOUNT_MISMATCH`, `CLOUDFLARE_UNREADABLE`, `ACCESS_VALUE_INVALID`, `STATE_STORE_NOT_CURRENT`, `STATE_BACKEND_LOCAL`, `STATE_STORE_NOT_PREVIEW_DEFAULT`, `STATE_UNREADABLE`, `STAGE_OWNED_ELSEWHERE`, `PREVIEW_URL_INVALID`, `PLAN_TOUCHES_OTHER_NAMES`, `NOT_EMPTY_AFTER_DESTROY`.

### What the stack must do in a preview stage

`alchemy.run.ts` (whoever moves the Worker under Alchemy owns the file; these are this package's requirements on it):

- When `isPreviewStage(stage)`: declare **no** Access application; bind `APP_ENV=preview`, `ACCESS_TEAM_DOMAIN` from `PREVIEW_ACCESS_TEAM_DOMAIN`, `ACCESS_AUD` from `PREVIEW_ACCESS_AUD`, `PREVIEW_AGENT_CLIENT_ID` from `PREVIEW_VERIFIER_CLIENT_ID`, `PREVIEW_AGENT_ROLE=member`; name the Worker `previewWorkerName(id, stage)` with workers.dev on; give each database a name that contains the stage; use the default state store (`Cloudflare.state()` with no `workerName` or `domain`), whatever `service.yaml` `alchemy.stateStore` says for production. The merged stack first gave every stage the store `service.yaml` names; the owner ruled that wrong (a production `workerName` or `domain` belongs to the production account), so `alchemy.run.ts` now chooses the default store for a Preview run, judged as the file loads from the `--stage` argument or `KIT_PREVIEW_OWNER` (`isPreviewRun` in `stack-stage.mjs`), because the store is chosen before the stage is known to the program.
- (Already so in the merged `alchemy.run.ts`: `stageKind`, `previewSignInFrom`, `resourceNameFor`, the `KIT_PREVIEW_OWNER` check and the `Cloudflare.state()` default. `alchemy.adoptWorker` is production-only there: a Preview prints a note and ignores it, and the script never passes `--adopt`. The stack trims `KIT_PREVIEW_OWNER`; the guard compares the untrimmed value, so a padded marker is refused first.)
- Return the outputs `url` (the Worker's `https://<worker>.<subdomain>.workers.dev` address) and `previewOwner` (the value of `KIT_PREVIEW_OWNER`, checked against the marker pattern).
- When `KIT_PREVIEW_OWNER` is set and the stage is not a preview stage, stop (`Effect.die`). An empty `PREVIEW_ACCESS_*` value is bound as empty, so the Worker fails closed (record 0003, section 6).
- The guarded production commands (`infra:plan`, `infra:apply`, `infra:drift`) refuse `KIT_PREVIEW_OWNER` up front (`infra:apply` and `infra:unlock` through `environmentProblem`; `infra:plan`, `infra:drift` and the clone launcher through `previewOwnerProblem`, the same check without the terminal and agent tests, because plan and drift are read-only; all in `tooling/kit/infra-guard.mjs`), so it cannot switch a production run to the default store as the file loads.
- The owner check reads the stage's `output`: on exit 0, only empty output or the literal `null` means the stage has no outputs; otherwise the trimmed output must be exactly one JSON object (a log line, a second value or a truncated write is not) or it is `STATE_UNREADABLE`, on deploy and on teardown, before any deploy or destroy.

For teardown, the same plan checker takes `<stage> --teardown` after the owner check and
before the final state store check. Alchemy plans removal without evaluating the stack
program. Only settled delete rows for this stack, stage and account may proceed. The stored
provider name must match the recorded name on each row, and the usual name and consumer
checks still apply. Saved IDs must have the provider's format and be unique within each
type. R2 uses the bucket name and jurisdiction. The check refuses local state, parent
Workers, attached routes and custom domains, and requests to empty a bucket. In the
legacy list of Worker domains, it accepts only the stage Worker’s usual `workers.dev`
address. Retained rows and separate action nodes stop the job.

The plan handle closes before the existing CLI runs. The check cannot confirm an ID's
current owner, see live attachments absent from state or exclude a concurrent state
change between the two processes. The CLI still has to succeed and the final state read
must confirm the stage is gone.

### What is posted on the pull request

One comment by `github-actions[bot]`, created once and edited in place, found by the marker on its second line **and** that author (a comment by anyone else carrying the marker is ignored):

```text
## Preview
<!-- kit:pr-preview -->

| Stage          | `pr-12`                                                          |
| -------------- | ---------------------------------------------------------------- |
| URL            | https://my-app-pr-12.example-subdomain.workers.dev               |
| Commit         | 0123456789abcdef0123456789abcdef01234567                         |
| preview-verify | passed (report in artifact `preview-verify-pr-12`)                |
| Run            | https://github.com/<owner>/<repository>/actions/runs/<run id>    |
```

Its states: **Ready** (deployed, verify passed), **Verify failed** (deployed, URL shown, verify failed), **Deploy failed** (the step it stopped at), **Refused** (the code and its sentence), **Removed** (destroyed, or nothing was deployed), **Remove failed** (the code; the stage is still there). When the token expires within 14 days a line says so with the date. The body is built only from the stage, the validated URL, the head SHA, the step results, the error code and `GITHUB_SERVER_URL`/`GITHUB_REPOSITORY`/`GITHUB_RUN_ID`: never the title, the branch name, the description or any text from the pull request. It does not start with `## Verification report`; that comment stays the job of the `verify-preview` skill, which links this run's artifact.

### Dry-run mode and `act`

Dry-run is on when `--dry-run` is passed, when `KIT_PREVIEW_DRY_RUN=1`, or when `ACT=true` (set by `act`; a run under `act` can never deploy). In dry-run:

- every guard runs exactly as in a real run, on the same inputs;
- Cloudflare is answered from a fixture file (`KIT_PREVIEW_FIXTURE`, default `tooling/kit/fixtures/pr-preview/cloudflare-ok.json`); the real `fetch` is replaced by one that throws if called;
- Alchemy is not started; each command it would run is printed as `DRY RUN: vp exec alchemy deploy --stage pr-12 --yes (env: CI, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, KIT_PREVIEW_OWNER, …)`, names only, never a value;
- outputs are written as in a real run, with `dry-run=true`; the Verify step is skipped; the `comment` job prints the body instead of posting it.

Run it with `act` (Docker needed) from the repository root:

```sh
act pull_request -W .github/workflows/pr-preview.yml -e tooling/kit/fixtures/pr-preview/github-opened.json \
  --var PREVIEW_CLOUDFLARE_ACCOUNT_ID=0123456789abcdef0123456789abcdef -s PREVIEW_CLOUDFLARE_API_TOKEN=dry-run-not-a-token
```

Expected: `deploy` and `comment` succeed and print `DRY RUN` lines for the plan check and `deploy`. With `github-closed-merged.json`, `teardown` prints the removal plan and `destroy` lines. With `github-fork.json`, `deploy` and `teardown` are skipped. The same fixtures drive `tooling/kit/pr-preview.test.mjs`, so `vp run ready` covers dry-run without Docker.

### The GitLab twin

When `copier.yml` `forge` is `gitlab`, `.gitlab-ci.yml` gains two jobs, using the same script:

| Job                | Runs when                                                                                                                                       | What                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `preview:deploy`   | `$CI_PIPELINE_SOURCE == "merge_request_event"` and `$CI_MERGE_REQUEST_SOURCE_PROJECT_ID == $CI_PROJECT_ID` and `$PREVIEW_CLOUDFLARE_ACCOUNT_ID` | `vp run pr-preview -- deploy`, then `preview:verify` |
| `preview:teardown` | `when: manual`, started by GitLab as the environment's `on_stop` job                                                                            | `vp run pr-preview -- teardown`                      |

Both: `interruptible: false` (the file's default is `true`, which would cancel a deploy half way), `resource_group: preview/pr-$CI_MERGE_REQUEST_IID` (one job per stage at a time), `environment: { name: preview/pr-$CI_MERGE_REQUEST_IID, url: $PREVIEW_URL, on_stop: preview:teardown, auto_stop_in: 14 days }` on deploy and `action: stop` on teardown. The URL reaches the environment through a dotenv report (`preview.env`, holding only `PREVIEW_URL`). GitLab shows it on the merge request ("View app"), so the twin posts no note and needs no API token. The two secrets are CI/CD variables that are masked, hidden and scoped to the environment `preview/*`; they cannot be protected, because merge request branches are not protected branches. The image installs Chromium for `preview-verify` (`CHROME_PATH=/usr/bin/chromium`). A project with `READY_RUNS_LOCALLY=true` has no pipelines and so no Previews.

GitLab's documentation (https://docs.gitlab.com/ci/environments/, read on 4 Dec 2026) says it stops an environment "when the associated branch is deleted or merged"; it does not say a merge request closed without merging stops it. So a merge is covered, a plain close is covered by `auto_stop_in` (and a person can start `preview:teardown` by hand), and `docs/previews.md` says so. `auto_stop_in` is the backstop; a later push deploys again.

### Files this work adds or changes

Adds `.github/workflows/pr-preview.yml`, `tooling/kit/preview-stage.mjs` (and its `.d.mts`), `tooling/kit/pr-preview-plan.mjs`, `tooling/kit/pr-preview.mjs`, `tooling/kit/pr-preview-comment.mjs`, their tests, `tooling/kit/fixtures/pr-preview/`, and `docs/previews.md` (the person's one-time setup above, the token's name, scopes and replacement, and recovery steps). Changes `tooling/kit/state-store.mjs` (the `destroy` kind of `alchemyInvocation`), `.gitlab-ci.yml`, `package.json` (the `pr-preview` script), the header comment of `ci.yml` (it stays credential-free; Previews now come from `pr-preview.yml`), `docs/delivery.md` (the Preview lane), and the `ship-change` and `verify-preview` skills (wait for the Preview comment, not Workers Builds).

## States and failure cases

| Event                                                    | What happens                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `opened` (draft or not)                                  | Guards; store check; stage state read (absent: new stage); the plan check `pr-preview-plan.mjs pr-<n>` (prints the rows, refuses foreign names); `alchemy deploy --stage pr-<n> --yes`; outputs read; URL validated; `preview-verify`; comment **Ready** or **Verify failed**.                                                                                                                             |
| `synchronize` (a push)                                   | Same. The stage exists and its `previewOwner` matches, so Alchemy updates it in place. The comment is edited to the new commit.                                                                                                                                                                                                                                                                            |
| `reopened`                                               | Same as `opened`. The teardown removed the stage, so it is created again with the same name and owner.                                                                                                                                                                                                                                                                                                     |
| `closed`, not merged                                     | `teardown`: guards; store check; state read. Absent: exit 0, `removed=nothing`. For a stage we own, check the removal plan before `alchemy destroy --stage pr-<n> --yes`, then read again; anything left is `NOT_EMPTY_AFTER_DESTROY` (exit 1). Comment **Removed** or **Remove failed**.                                                                                                                  |
| `closed`, merged                                         | Identical to not merged. The merged code reaches production only through the person's production apply; the Preview is not promoted.                                                                                                                                                                                                                                                                       |
| The plan names something that is not this stage's        | `PLAN_TOUCHES_OTHER_NAMES`, exit 3, before `alchemy deploy`: a row that adopts, a row of a type a Preview may not plan, a row of an allowed type with no name, or a name lacking `pr-<n>` as a whole segment (a fixed name, `alchemy-state-store`, a production name). A stack that chose any state store but the default stops first with `STATE_STORE_NOT_PREVIEW_DEFAULT` (plan exit 4).                |
| Deploy fails half way                                    | Alchemy has written state for what it created and no outputs. The job is red; the comment says **Deploy failed** and the step. The next push deploys again and Alchemy reconciles. A stage with state but **no outputs at all** still belongs to this pull request. A close checks the saved resources and stops on any unresolved rows before removal. A failed preview-verify alone leaves the stage up. |
| Teardown of a stage that does not exist                  | State read reports the path missing (`stateReadOutcome` → `empty`): exit 0, nothing destroyed, `removed=nothing`. The comment is edited only if one exists (a fork's or a never-deployed pull request has none).                                                                                                                                                                                           |
| A second push while a deploy runs                        | The workflow's concurrency group is per pull request with `cancel-in-progress: false`: the running deploy finishes, the newest push waits, and any older waiting run is cancelled by GitHub. A close while a deploy runs waits for it, then removes the stage. GitLab: `resource_group` and `interruptible: false` give the same order.                                                                    |
| The token expires (or is revoked)                        | The verify call answers not `active`, or 401/403: `TOKEN_NOT_ACTIVE`, exit 3, before Alchemy starts. Deploys and removals stop; nothing else breaks. Within 14 days of `expires_on` every run warns (`::warning::`) and the comment says when. After a person replaces the secret, they re-run the failed **Remove Preview** runs (`docs/previews.md` gives the `gh run list` and `gh run rerun` lines).   |
| The store is missing or outdated                         | `STATE_STORE_NOT_CURRENT`, exit 3, before Alchemy starts: `alchemy deploy --yes` would otherwise create or upgrade it (`updateStateStore: options.yes`, `State/Provisioning.ts`). The message names the person's step, `vp run state:bootstrap` in the preview account.                                                                                                                                    |
| Cloudflare unreachable, 5xx, non-JSON, `success: false`  | `CLOUDFLARE_UNREADABLE`, exit 3. Nothing is assumed; re-run.                                                                                                                                                                                                                                                                                                                                               |
| The stack needs a permission the token lacks (R2, KV, …) | Alchemy fails with 403 part way: the "deploy fails half way" row. Widening the token is a new decision record, never a change in this workflow.                                                                                                                                                                                                                                                            |
| Variables not set (the kit itself, a fresh copy)         | `vars.PREVIEW_CLOUDFLARE_ACCOUNT_ID == ''`: `deploy` and `teardown` are skipped, so a repository without a preview account is not red. The guard still refuses an empty value (`ACCOUNT_VARIABLE_EMPTY`) if anything calls it.                                                                                                                                                                             |
| Fork or Dependabot pull request                          | Jobs skipped; no secret is read; no comment (their `GITHUB_TOKEN` is read-only).                                                                                                                                                                                                                                                                                                                           |

## Must refuse

Each case below is a row in a test. "Refuse" means the guard throws the code shown and no Alchemy process and no Cloudflare write happens.

### Stage names (`isPreviewStage`, `guardDeploy`, `guardTeardown`: `STAGE_NOT_PREVIEW`)

The accepted form is `pr-` then a number with no leading zero, 1 to 9 digits, ASCII only, nothing else. That is a strict subset of the contract's `^pr-\d+$`.

**Decision on `pr-01`: refused.** A pull request has one number, so it gets one stage name. Accepting `pr-01` would let two names address one pull request, and a teardown of `pr-1` would leave `pr-01` behind. `pr-0` is refused too: no pull request is number 0.

| Input (as a JavaScript string literal)                                                         | Why it must fail                                                                   |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `"pr-1 "`, `" pr-1"`, `"pr-1\t"`                                                               | surrounding white space; the guard never trims                                     |
| `"pr-1\n"`, `"pr-1\r\n"`, `"pr-1\r"`                                                           | trailing newline; `$` matches before it in PCRE, Python and Ruby                   |
| `"pr-1\u0000"`, `"pr-\u00001"`                                                                 | NUL                                                                                |
| `"pr-01"`, `"pr-001"`, `"pr-0"`                                                                | leading zero, zero                                                                 |
| `"PR-1"`, `"Pr-1"`, `"pR-1"`                                                                   | case; Alchemy's own `--stage` check is case-insensitive (`/…/gi`)                  |
| `"pr-1-prod"`, `"pr-1_prod"`, `"pr-1/x"`, `"pr-1/../prod"`, `"pr-1*"`, `"pr-*"`, `"pr-?"`      | suffixes, path separators (state paths are `<stack>/<stage>`), globs               |
| `"prod"`, `"production"`, `"preview"`, `"live_runner"`, `"dev_runner"`, `"pr"`, `"pr-"`        | not a preview stage; `live_$USER` is Alchemy's fallback when `--stage` is missing  |
| `""`, `undefined`, `null`, `1`, `["pr-1"]`, `{ toString: () => "pr-1" }`, `new String("pr-1")` | empty, or not a primitive string                                                   |
| `"pr-١"` (U+0661), `"pr-１"` (U+FF11), `"pr-𝟏"` (U+1D7CF), `"pr-¹"` (U+00B9)                   | Unicode digits; NFKC would fold some of them to `1`, so the guard never normalises |
| `"pr－1"` (U+FF0D), `"pr‐1"` (U+2010), `"pr‑1"` (U+2011), `"pr–1"` (U+2013), `"pr−1"` (U+2212) | hyphen lookalikes                                                                  |
| `"рr-1"` (Cyrillic U+0440), `"pг-1"` (U+0433)                                                  | letter lookalikes                                                                  |
| `"pr-​1"`, `"﻿pr-1"`, `"pr-1‍"`, `"pr-­1"`, `"‮pr-1"`                                               | zero-width, byte order mark, soft hyphen, bidirectional override                   |
| `"pr--1"`, `"pr-+1"`, `"pr-1e3"`, `"pr-0x1"`, `"pr-1.0"`, `"pr_1"`, `"pr 1"`                   | other number spellings and separators                                              |
| `"pr-1000000000"` (10 digits), `"pr-9007199254740993"`, `"pr-" + "9".repeat(100000)`           | too long; rejected by the 12-character limit before any pattern test               |

Also: a stage that is a valid name but not `previewStageName(context.number)` (`STAGE_NUMBER_MISMATCH`), for example `stage: "pr-7"` with the event's number 8.

### The pull request number (`readPullRequestContext`: `EVENT_NUMBER_INVALID`)

The number comes from the event payload (`pull_request.number`, a JSON number) or GitLab's `CI_MERGE_REQUEST_IID`, never from a branch name, ref name, title or description. The script does not read `GITHUB_HEAD_REF`, `GITHUB_REF_NAME`, `CI_COMMIT_REF_NAME`, `CI_MERGE_REQUEST_SOURCE_BRANCH_NAME`, `CI_MERGE_REQUEST_TITLE` or `CI_MERGE_REQUEST_DESCRIPTION` at all.

- GitHub payloads with `number` as `"7"`, `7.5`, `-7`, `0`, `1e10`, `null`, missing, or no `pull_request` object; an `act` fixture that writes the number as a string.
- A payload whose branch is named `pr-99` and title `Fix pr-99` while `number` is 12: the stage is `pr-12`.
- GitLab `CI_MERGE_REQUEST_IID` of `""`, unset, `"07"`, `"7 "`, `"７"`, `"7\n"`, `"1000000000"`.

### The account (`ACCOUNT_*`, `TOKEN_*`)

- `PREVIEW_CLOUDFLARE_ACCOUNT_ID` unset, `""` or white space only: `ACCOUNT_VARIABLE_EMPTY`.
- Not exactly 32 lowercase hex: uppercase, 31 or 33 characters, a trailing newline, a leading space, a full-width digit: `ACCOUNT_VARIABLE_INVALID`.
- Equal to `PRODUCTION_CLOUDFLARE_ACCOUNT_ID` when that is set: `ACCOUNT_IS_PRODUCTION`.
- `GET /accounts/{preview id}/tokens/verify` not HTTP 200 with `success: true` and `status: "active"` (an expired, disabled or user-owned token, or a token of another account): `TOKEN_NOT_ACTIVE` or `TOKEN_ACCOUNT_MISMATCH`.
- `GET /accounts` lists no account, any account other than the preview account, or more than one: `TOKEN_ACCOUNT_MISMATCH`. A token that reaches the production account, or two accounts, is refused even if one of them is the preview account.
- `PREVIEW_CLOUDFLARE_API_TOKEN` empty: `TOKEN_MISSING`.
- The job's environment already sets `CLOUDFLARE_ACCOUNT_ID` to anything other than the preview id, or sets `CLOUDFLARE_API_KEY`, `CLOUDFLARE_EMAIL`, `CLOUDFLARE_ACCOUNT_EMAIL`, `ALCHEMY_PROFILE` or `ALCHEMY_STAGE`: `ACCOUNT_STEERED`. (They are also removed from the child's environment.)

### Triggers, forks and where the run happens

- `GITHUB_EVENT_NAME` other than `pull_request`: `pull_request_target`, `workflow_run`, `issue_comment`, `push`, `workflow_dispatch`, `schedule`, `merge_group`, `repository_dispatch`: `WRONG_TRIGGER`. The workflow file declares no trigger but `pull_request` (static test).
- A fork: `pull_request.head.repo.id` differs from `pull_request.base.repo.id` or from `repository.id` (and `GITHUB_REPOSITORY_ID` when set), or `head.repo` is `null` (deleted fork): `FORK`. The guard compares ids, not the `fork` flag, because a repository that is itself a fork of the kit has `fork: true` on its own branches.
- GitLab: `CI_PIPELINE_SOURCE` not `merge_request_event`, or `CI_MERGE_REQUEST_SOURCE_PROJECT_ID` not equal to `CI_PROJECT_ID` (a parent-project pipeline run for a fork's merge request): `FORK` or `WRONG_TRIGGER`.
- `deploy` on a `closed` event, `teardown` on any other action, or GitLab `teardown` without `CI_ENVIRONMENT_ACTION=stop`: `WRONG_ACTION`.
- Not in CI (`CI` not `true`, or neither `GITHUB_ACTIONS=true` nor `GITLAB_CI=true`) and not dry-run: `NOT_IN_CI`. A person's or an agent's machine can only dry-run it.
- A Preview store that is not the preview account's default (`alchemy-state-store`, no `domain`), such as `service.yaml`'s production `workerName` or `domain`: `STATE_STORE_NOT_PREVIEW_DEFAULT`. The script resolves the default itself and passes it on, and uses it for the store check, the token and every Alchemy command.
- `service.yaml` `alchemy.stateStore.backend: local`: `STATE_BACKEND_LOCAL` (state on a throw-away runner would be lost and the stage could never be removed).

### Injection into a shell (static tests on the workflow files)

- Any `${{` inside a `run:` block. Values reach scripts through `env:` only.
- Any reference, anywhere in `pr-preview.yml`, to `github.event.pull_request.title`, `.body`, `.head.ref`, `.head.label`, `.user.login`, `github.head_ref`, `github.event.head_commit`, or `github.event.comment`. Example that must fail the test: `run: echo "${{ github.event.pull_request.title }}"`, and `env: { BRANCH: "${{ github.head_ref }}" }`.
- `secrets.` anywhere but the `env:` of the steps with ids `stage` and `verify`; `secrets.PREVIEW_CLOUDFLARE_API_TOKEN` anywhere but step `stage`.
- An action not pinned to a 40-character commit SHA; `actions/checkout` without `persist-credentials: false`; workflow-level permissions other than `{}`; `pull-requests: write` on a job that has an environment.
- GitLab preview jobs: any reference to `CI_MERGE_REQUEST_TITLE`, `CI_MERGE_REQUEST_DESCRIPTION`, `CI_COMMIT_REF_NAME`, `CI_COMMIT_BRANCH`, `CI_MERGE_REQUEST_SOURCE_BRANCH_NAME`, `CI_COMMIT_MESSAGE`, `CI_COMMIT_TITLE`; `interruptible` not `false`; no `resource_group`.
- The script never spawns with `shell: true` and passes the stage as its own argument (unit test on the spawn call).

### Ownership (`STAGE_OWNED_ELSEWHERE`, `STATE_UNREADABLE`)

- Deploy or teardown when the stage's outputs hold `previewOwner: "github:999#12"` and this run is `github:123#12` (another repository with the same `service.yaml` id in the same preview account).
- Outputs present without a `previewOwner` (a completed deploy that this workflow did not make, such as `alchemy deploy --stage pr-12` run by hand).
- `previewOwner` malformed: `"github:123#12\n"`, `"github:123#012"`, `"GitHub:123#12"`.
- The state read fails for any reason other than "path does not exist": `STATE_UNREADABLE`; the teardown does not guess.
- Production is never reachable: the stage is never `prod`, and the token works only in the preview account.

### The plan (`PLAN_TOUCHES_OTHER_NAMES`)

- A row whose name is `alchemy-state-store`, a bare stack id (the production Worker), `<id>-users-production`, or any name without `pr-<n>` as a whole segment between `-` delimiters (`pr-1` does not match a name of `pr-12`; `pr-12x` and `xpr-12` do not match `pr-12`).
- A row whose action is `adopted`, or with `deferredAdoption`.
- A row's prior name (a delete or an orphan) that lacks the segment.
- A row whose type is not one of `Cloudflare.Worker`, `Cloudflare.D1Database`, `Cloudflare.R2.Bucket`, `Cloudflare.KV.Namespace`, `Cloudflare.Queues.Queue`, `Cloudflare.Queues.Consumer`: an account singleton (`Cloudflare.Workers.Subdomain`, `Cloudflare.Workers.AccountSetting`), DNS, a route, a custom domain, Access, a token, or a type nobody listed. The refusal names the type.
- A row of an allowed type with any name prop (`name`, `title`, `scriptName`, `workerName`, `databaseName`, `bucketName`, `workflowName`, `queueName`) that lacks the stage segment, for example a queue consumer whose `scriptName` is `alchemy-state-store`.
- A prop that reaches beyond the stage, in `props` or `prior.props` and not empty: a D1 database's `clone`, an R2 bucket's `domains`, a Worker's `domain` or `routes`. The message names the prop. The kit's own Preview stack sets none (its Worker gets `domain` in production only).
- A queue consumer missing `queueId` or `scriptName` on either side of a change. Declare the direct `queueId` output of a named queue in this stack. A literal id in the declaration is always refused, even when it matches a stored id.
- An existing consumer whose stored id cannot be traced to exactly one queue in the same plan. Require settled state, matching names, ids and provider attributes, both account ids matching the Preview account checked by the parent guard and the queue's recorded downstream link to the consumer. Recheck those records when a consumer is removed. An unchanged consumer must still declare the direct reference.
- A Worker or dead-letter queue without a stage name or a direct `workerName` or `queueName` output of a named resource of the right type in this plan. Refuse a dead-letter queue that sends failures back to the input queue.
- A value marked as computed, redacted or otherwise unavailable in place of a name or queue id. Only `$afterApply: true` denotes an output in a plan document. For consumers the guard also checks the original expressions because the document omits the source resource and property.
- A row of an allowed type with no name prop at all (Alchemy's default name is cut from the right when long and can lose the stage; the message says to use `context.name("<base>")`). The Queue consumer always has a `scriptName`, so it is never nameless.
- A stack file that reports no `chosenStateStore`, or one whose store is not the Cloudflare backend with no `workerName` (or the default's) and no `domain`: `STATE_STORE_NOT_PREVIEW_DEFAULT`, from the plan step.
- A plan that is not a list of rows the guard can read: refused, not skipped.

### Values that go into bindings or the comment

- `PREVIEW_ACCESS_AUD` non-empty and not 64 lowercase hex, or `PREVIEW_ACCESS_TEAM_DOMAIN` non-empty and not `<label>.cloudflareaccess.com` in lowercase ASCII: `ACCESS_VALUE_INVALID`. (Empty is allowed: the Worker then refuses every request and preview-verify fails, as the record says.)
- The `url` output not `https://<previewWorkerName(id, stage)>.<label>.workers.dev` with an optional trailing `/` and nothing else (another host, `http:`, a path, a query, user info, a port, an uppercase or Unicode host such as `https://my-app-pr-12.example.workers.dev.evil.test`): `PREVIEW_URL_INVALID`. preview-verify is not run and the service token is not sent anywhere.
- Every value written to `$GITHUB_OUTPUT` or `preview.env` is checked against its pattern first, so no value can carry a newline into a second output.

## Oracle

| Property                                             | Contract text (quoted)                                                                                                                                                       | Check that proves it                                                                                                                                                                       | Test                                                                                                                      |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Each pull request plans and deploys `pr-<n>`         | Plan: "a workflow that on each PR plans and deploys stage `pr-<n>` with the preview-account token"                                                                           | Dry-run of `opened`, `synchronize`, `reopened` fixtures records the plan check for `pr-12` then `deploy --stage pr-12 --yes`, in that order, with `CLOUDFLARE_ACCOUNT_ID` = the preview id | `tooling/kit/pr-preview.test.mjs` "deploys pr-<n> on opened, synchronize and reopened"                                    |
| The URL is posted                                    | Plan: "posts the Preview URL"                                                                                                                                                | Comment renderer output for each state; upsert finds only the bot's comment with the marker                                                                                                | `tooling/kit/pr-preview-comment.test.mjs`                                                                                 |
| preview-verify runs                                  | Plan: "runs `preview-verify`"                                                                                                                                                | Workflow has step `verify` after `stage`, with `PREVIEW_URL` from `steps.stage.outputs.url` and no Cloudflare secret                                                                       | `tooling/kit/pr-preview-workflow.test.mjs` "verify step"                                                                  |
| Teardown destroys only `^pr-\d+$`, and only this one | Plan: "on PR close destroys only a stage matching `^pr-\d+$`"; record 0003 §5: "it destroys `pr-<n>` for that number and no other"                                           | Every name in "Must refuse" throws `STAGE_NOT_PREVIEW`; every accepted name also matches `/^pr-\d+$/`; mismatched number throws `STAGE_NUMBER_MISMATCH`                                    | `tooling/kit/preview-stage.test.mjs` "guardTeardown refuses …" (one case per row) and a property test over random strings |
| Guards run before Alchemy                            | Record 0003 §5: "The guard checks the stage name against the pattern and the account against the configured preview account before it calls Alchemy, and refuses otherwise." | Each refusal fixture: spawn mock called zero times, fetch mock never called with a non-GET                                                                                                 | `tooling/kit/pr-preview.test.mjs` "refusals start no Alchemy process"                                                     |
| Only the preview account                             | Plan, maintainer's decision: "The CI token lives only there"; brief: refuse "on mismatch or when the variable is empty"                                                      | Account rows of "Must refuse" with stubbed verify and `/accounts` answers                                                                                                                  | `tooling/kit/preview-stage.test.mjs` "account guard"                                                                      |
| Forks never get the secret                           | Plan: "forks never get the secret"; record 0003 §5: "the workflow never uses `pull_request_target`"                                                                          | Static: only `pull_request` trigger, job `if` on same repository; guard: fork and trigger fixtures refused                                                                                 | `pr-preview-workflow.test.mjs` "triggers"; `pr-preview.test.mjs` "fork fixtures"; `act` with `github-fork.json`           |
| No shell injection                                   | Brief: "scripts injecting `${{ github.event.pull_request.title }}` or head ref into a shell"                                                                                 | Static rules in "Injection into a shell"                                                                                                                                                   | `pr-preview-workflow.test.mjs` "no expressions in run blocks" with planted bad copies of the file                         |
| One job per stage at a time                          | Record 0003 §5: "One job per stage runs at a time."                                                                                                                          | Workflow concurrency group is `pr-preview-${{ github.event.pull_request.number }}` with `cancel-in-progress: false`; GitLab `resource_group` and `interruptible: false`                    | `pr-preview-workflow.test.mjs` "concurrency"                                                                              |
| The store is never created or upgraded by CI         | Record 0003 §2: "every CI job run[s] Alchemy with `CI=true` and check[s] for the store before calling Alchemy … None of them ever creates or upgrades the store."            | `store` of `missing`, `outdated` or `unknown` throws `STATE_STORE_NOT_CURRENT`; `childEnv.CI === "true"`                                                                                   | `preview-stage.test.mjs` "store must be current"                                                                          |
| Token name, scopes and lifetime documented           | Plan: "the token name and scopes documented"; maintainer's decision: "90 days, Workers Scripts Edit, D1 Edit, Account Settings Read, Secrets Store Read"                     | `docs/previews.md` names the token and lists exactly those four permissions and 90 days                                                                                                    | `pr-preview-workflow.test.mjs` "docs list the token" (reads the doc)                                                      |
| Sign-in stays closed without a verified identity     | Record 0003 §6: "If either is missing, the Preview deploys but refuses every API request, and `preview-verify` fails."                                                       | The preview stage binds the two variables; empty stays empty; malformed is refused                                                                                                         | `preview-stage.test.mjs` "access values"; the Worker's existing fail-closed tests in `packages/app-worker`                |
| GitLab equivalent                                    | Plan: "a GitLab equivalent if the forge option is GitLab"                                                                                                                    | `.gitlab-ci.yml` has both jobs with the rules above; the script's GitLab context refuses forks and bad iids                                                                                | `pr-preview-workflow.test.mjs` "gitlab twin"; `preview-stage.test.mjs` "gitlab context"                                   |
| Tested without deploying                             | Plan: "workflow tested with `act` or a dry-run mode; teardown guard unit-tested"                                                                                             | Dry-run fixtures in the test suite; `act` run recorded in the pull request                                                                                                                 | `pr-preview.test.mjs`; `preview-stage.test.mjs`                                                                           |
| No Worker Previews beta                              | Plan risk: "Worker Previews (`preview: { of }`) is a private beta: … deploys full `pr-<n>` stages instead"                                                                   | No `preview:` key in the stack; each stage has its own Worker name                                                                                                                         | `pr-preview-workflow.test.mjs` "no preview-of"                                                                            |
| No secret in output                                  | `tooling/kit/deploy.mjs`: credentials are "never printed and never put on a command line"                                                                                    | In every dry-run test, stdout and stderr do not contain the fake token or client secret; spawn argv never contains them                                                                    | `pr-preview.test.mjs` "never prints the token"                                                                            |

## Residual risk

Both are contained by the account boundary (the token reaches the preview account only) and both need deliberate code in the pull request, so they are accepted and written down here.

- The plan the name guard checks is the plan `pr-preview-plan.mjs` makes in its own process. It is not the plan `alchemy deploy` re-plans and runs afterwards; code that plans differently on the second load (reading the clock, the network or a file that changes) could pass the first and do something else in the second.
- Alchemy actions (`native.actions` in the engine plan) are not checked. The plan document lists resources, and the guard reads only those.

## Out of scope

- Production: planning, applying or exporting the `prod` stage, and any production credential. CI never holds one.
- Creating or upgrading the state store in either account (`vp run state:bootstrap` is a person's step), and the retained export bucket. Preview stages are not exported.
- Creating the preview account, its Zero Trust team, the `all_workers` Access application, the service token, the state store bypass, or the CI token, and storing or replacing the token. `docs/previews.md` describes them; a person does them.
- Widening the token (R2, KV, Queues, custom domains, a preview zone). That needs a new decision record.
- A scheduled sweep of stages whose pull request is closed. Recovery from a missed removal is re-running the failed run.
- Cloudflare's Worker Previews (`preview: { of }`), Workers Builds, and posting the `## Verification report` (the `verify-preview` skill's job).
- Moving the Worker under the Alchemy stack; this note only states what a preview stage of that stack must do.
