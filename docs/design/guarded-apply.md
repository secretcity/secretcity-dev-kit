# Design: the guarded production apply

Status: design note, written before the code. The builder continues this branch (`infra/guarded-apply`) from this
commit. The **Interface** section is frozen once this note lands: other packages (the CI Previews workflow, the agent
eval suite, the release notes and the skills) may rely on it exactly as written. Changing it needs a new design note
that says what breaks.

## What this package does, in one paragraph

A person changes production only through two commands. `vp run infra:plan` shows what would change and prints a short
**plan code**: a 12-character fingerprint of that exact plan, the commit it was made from, the stage and the account.
`vp run infra:apply <code>` is run by a person at their own terminal; it runs from a fresh clone of `origin/main` (see "A fresh clone"). It takes a lock
so no second apply runs at the same time, plans again, and refuses unless the new plan has the same code. Then it refuses
deletions unless the person said `--allow-destroy`, exports the current state to the retained export bucket, applies
exactly the plan it just checked, and finally plans once more and requires that plan to be empty. `vp run infra:drift`
is a read-only check that exits non-zero when production differs from the code or from the stack's record.

## What the source says (Alchemy 2.0.0-beta.85, read on 3 Dec 2026)

Paths are inside `node_modules/alchemy` (`alchemy/…`) and `node_modules/@alchemy.run/cloudflare` (`cloudflare/…`) at
the versions the kit pins (`pnpm-workspace.yaml` catalog: `alchemy` and `@alchemy.run/cloudflare` `2.0.0-beta.85`).

### 1. The Cloudflare state store has no lock, no version check and no compare-and-swap

Two applies against the same stack and stage can run at the same time and both write. Neither notices the other.

- The store Worker's Durable Object writes every resource row with a plain, unconditional `storage.put`:
  `cloudflare/src/StateStore/Store.ts:163-169` (`set`), and deletes with a plain `storage.delete`: `Store.ts:179-180`.
- The HTTP handler passes the write straight through, with no precondition: `cloudflare/src/StateStore/Api.ts:248-267`
  (`setState` calls `.set(...)` then `registerStack`).
- The HTTP API has no lease, lock or version route at all: `alchemy/src/State/HttpStateApi.ts:99-211` lists
  `listStacks`, `listStages`, `listResources`, `getState`, `setState`, `deleteState`, `deleteStack`,
  `getReplacedResources`, `getStackOutput`, `setStackOutput` and `getVersion`, nothing else.
- The client sends `PUT` with no condition header: `alchemy/src/State/HttpStateStore.ts:114-135`.
- Alchemy does have leases, but only in its bucket-backed store for S3 and Cloud Storage:
  `alchemy/src/State/BucketState.ts:24-27` ("Concurrent deploys of one stack and stage share the `__lease__.json` object,
  written with conditional puts"), with a 60-second lease at `BucketState.ts:49` and conditional acquisition at
  `BucketState.ts:247-253`. The comment in the CLI that "a remote state store holds one lease per stage per build"
  (`alchemy/src/Cli/commands/deploy.ts:172-173`) is about that store, not the Cloudflare one.
- The local file store (`alchemy/src/State/LocalState.ts`, used by `alchemy.stateStore.backend: local`) has no lock
  either: the file contains no lock, lease or exclusive-create code.

**Consequence:** the kit adds its own lock (Interface, "The lock"). It cannot fence Alchemy's own writes, so the lock
protects only applies that go through `infra:apply`; that limit is stated under Out of scope.

### 2. A plan made in one process is not bound to an apply made in another

- `alchemy deploy` plans and applies inside one process (`alchemy/src/Cli/commands/deploy.ts:184-217`): the plan it
  shows is the plan it applies. A separate `alchemy plan` run is not connected to a later `alchemy deploy`: the deploy
  plans again from whatever the repository and the state hold by then.
- The programmatic API keeps the two together: `Alchemist.plan` returns a `StackPlan` holding the engine plan and the
  built stack (`alchemy/src/Alchemist/Operations.ts:199-216`), and `Alchemist.apply(plan)` runs exactly that plan
  (`Operations.ts:291-293`). The stage's lease, where a store has one, stays open until the caller's scope closes
  (`Operations.ts:261-266`).

**Consequence:** `infra:apply` drives Alchemy in-process through `Alchemist.plan` and `Alchemist.apply`, hashes the
`StackPlan` it is about to apply, and never shells out to `alchemy deploy`. The existing script does shell out
(`tooling/kit/deploy.mjs:334` for the plan and `deploy.mjs:417` for `alchemy deploy --stage prod --yes`), so the plan a
person approved there is not provably the plan that ran.

### 3. `--yes` lets Alchemy create or upgrade the state store, even in CI

- `alchemy deploy --yes` sets `updateStateStore: true` (`alchemy/src/Cli/commands/deploy.ts:161`).
- A missing store is then deployed (`alchemy/src/State/Provisioning.ts:49-63`) and an outdated one upgraded
  (`Provisioning.ts:66-74`), whether or not `CI` is set.
- Without `--yes` and without `CI`, a missing store is still deployed with only an information line
  (`Provisioning.ts:57-62`), and an outdated one is upgraded after a terminal prompt (`Provisioning.ts:75-81`).
- With `CI=true` and without `--yes`, both stop with an error instead (`Provisioning.ts:57` and `:74`).

**Consequence:** every Alchemy call the guard makes runs with `CI=true` in its configuration and `updateStateStore:
false`, `adopt: false`. The store is created and upgraded only by `vp run state:bootstrap` (the state-store package).

### 4. What `CI=true` changes

- State store: never created or upgraded without `--yes` (above); store credentials are not written to the local cache
  (`cloudflare/src/StateStore/State.ts:460-463` and `:640-650`); the store's URL is not printed (`State.ts:655`); a lost
  encryption key is never replaced (`State.ts:474-477`).
- Credentials: in CI, Alchemy takes credentials only from the environment and never reads a profile
  (`alchemy/src/Auth/Resolve.ts:67-80`; `alchemy/src/Auth/Demand.ts:297-301`). Environment credentials win even outside
  CI when they are complete (`Resolve.ts:40-60`). For Cloudflare, `CLOUDFLARE_API_TOKEN` wins over
  `CLOUDFLARE_API_KEY` with `CLOUDFLARE_EMAIL` (`cloudflare/src/Auth/AuthProvider.ts:480-498`).
- Account: with `CI=true` and no `CLOUDFLARE_ACCOUNT_ID`, the local account id falls back to a placeholder instead of a
  profile (`cloudflare/src/LocalAccount.ts:14-24`).
- Prompts: Alchemy treats the session as non-interactive (`alchemy/src/Util/interactive.ts:66-75` and `:85-93`).

### 5. Can a plan be serialised deterministically?

Yes, with care. Nothing in the plan is time-based, but its natural order is not stable and parts of it are not data.

- The plan's shape: `Plan` has `resources`, `actions`, `deletions`, `actionDeletions`, `output` and an optional `destroy`
  flag (`alchemy/src/Plan.ts:240-284`). Each node carries `action`, `props`, the persisted `state`, `bindings`,
  `downstream` and, for a replace, `deleteFirst` (`Plan.ts:112-204`).
- Persisted state rows hold no timestamp: the fields are `resourceType`, `namespace`, `fqn`, `logicalId`, `instanceId`,
  `providerVersion`, `status`, `downstream`, `bindings`, `props`, `attr`, `removalPolicy`, `adoptionBlocked`,
  `propsIncomplete` and `providerMode` (`alchemy/src/State/ResourceState.ts:28-80`). `attr` is what the cloud returned
  and may hold the cloud's own timestamps and identifiers.
- Order: `describePlan` lists rows in object insertion order (`Plan.ts:321-334`); only the text renderer sorts
  (`Plan.ts:2494`). The guard sorts everything itself.
- Values that are not data: Alchemy's own display normaliser shows `Redacted` values as a placeholder, unresolved
  `Output` expressions as "known after apply", and effects and functions as "computed"
  (`alchemy/src/Cli/PropertyDiff.ts:130-161`). It sorts keys with `localeCompare` (`PropertyDiff.ts:152`), which depends
  on the machine's locale; the guard sorts by code unit instead.
- The `native` engine plan is marked internal ("its shape may change", `Operations.ts:206-210`). The guard reads it in
  one adapter function, pinned by a test to the catalog version, so an Alchemy upgrade that moves a field fails a test
  instead of silently changing every code.

### 6. Plan and drift are read-only

- `Plan.ts` contains no state write (`state.set`, `state.delete` or `state.setOutput` do not occur in it).
- The drift scan runs the engine's detection with `dryRun: true` (`alchemy/src/Drift.ts:535`, `Drift.ts:606-610`: "The
  plan is a read-only view"), and builds the stack without running its program
  (`alchemy/src/Alchemist/Drift.ts:58-63`). Writes happen only in a repair (`Drift.ts:227`), which the guard never runs.

## Interface (frozen)

### Commands

| Command                                          | Who runs it                     | What it does                                                                                    |
| ------------------------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------- |
| `vp run infra:plan [-- --stage prod] [--json]`   | anyone, agents included         | Read-only. Forces `CI=true`. Prints the plan and its plan code.                                 |
| `vp run infra:apply -- <code> [--allow-destroy]` | a person, at their own terminal | The guarded apply described below. `vp run infra:apply <code>` also works when no flag follows. |
| `vp run infra:drift [-- --stage prod] [--json]`  | anyone, agents included         | Read-only. Forces `CI=true`. Exits non-zero on drift.                                           |
| `vp run infra:unlock -- <lock id>`               | a person, at their own terminal | Clears a stale apply lock.                                                                      |

- **The guarded path is production only, and always plans from `main`** (`release` for the reference stack). Previews
  (A4) are outside this guard. `--stage` accepts only `prod` in this package, and `infra:apply` and `infra:unlock` act
  on `prod` only.
- `vp run deploy` and `vp run infra:deploy` stop being an apply path: they print the two-step path (plan, then apply with
  the code) and exit 2. `vp run state:export` stays, and writes through the same export function as apply (below),
  without taking the lock.
- The four `infra:*` scripts live in `package.json` `scripts`, never as cached `vite.config.ts` tasks: a replayed cache
  would show an old code or a "DONE" that did not happen.
- Inputs come from the committed `service.yaml`, from `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (environment
  first, else the ignored `.env`, as today), and from git. No other environment variable changes what is planned.

### New `service.yaml` key: the production account pin

`cloudflare.accountId`: the 32-character hexadecimal id of the production account. Empty or absent in the kit and in a
fresh copy. `infra:plan` for `prod` issues no code while it is empty, and `infra:apply` refuses. It is not a secret
(Cloudflare account ids identify, they do not authorise), and `kit:init` leaves it empty for the person to fill.

### Exit codes (all four commands)

| Code | Meaning                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0    | Done. For `infra:plan`: a plan was printed (with or without a code). For `infra:drift`: in sync.                                                                                                                                                                                                                                                                                                   |
| 2    | Usage: unknown flag, malformed code, a stage that is not allowed, extra arguments. Nothing was read from Cloudflare.                                                                                                                                                                                                                                                                               |
| 3    | Stopped before anything in the account changed: a refusal (any guard below) or an error before the apply began, including a signal or lost lock while the engine waits for the parent's reply (step 11a). The engine never exits 3 once it has entered the apply phase. The engine releases the lock it took; when the engine was killed (SIGKILL, power) the lock stays, and the message says so. |
| 4    | `infra:drift` only: drift found.                                                                                                                                                                                                                                                                                                                                                                   |
| 5    | `infra:apply` only: the apply began and did not finish cleanly (an apply error, an unexpected error after it began, a re-plan that is not empty, a re-plan that failed, the lock lost or not released, or the engine killed, or exiting with any code but 0, 3, 5 and 130, after it said it was applying: the parent maps those to 5). The account may have changed.                               |
| 130  | `infra:apply` only: Ctrl-C twice. The engine left at once and the lock stays (it names the lock id first); the parent words it INCOMPLETE when this came after the apply began.                                                                                                                                                                                                                    |

### Output shape

Stdout carries the result; stderr carries progress, Alchemy's own logs and diagnostics. These line prefixes on stdout
are frozen and appear at the start of a line: `PLAN CODE: `, `NO PLAN CODE: `, `DONE: `, `IN SYNC`, `DRIFT: `. On
stderr: `STOP: ` (exit 3), `INCOMPLETE: ` (exit 5, or exit 130 when Ctrl-C was pressed twice after the apply began, and nothing else) and `NOTE: ` (no exit code of its own: something the guard
could not tidy up, such as a scope that failed to close or a signal handler that failed to come off, said without changing
the outcome; it names the lock and `infra:unlock -- <id>` when the lock may still be held). A tidy-up failure before the
apply (exit 3) or after a confirmed apply (exit 0) is a `NOTE: `; row 14, an apply confirmed but its lock not released,
stays `INCOMPLETE: ` with exit 5 as the table says. Every value printed from the plan escapes control characters,
format characters (Unicode category Cf) and every non-ASCII character as `\u{…}`, so what a person reads is exactly what
was hashed and a lookalike letter in an address shows as its code point.

`infra:plan`, text form:

```
infra:plan  stack <id>  stage <stage>
commit      <40 hex>  (origin/<branch>: the tip of the stack's branch, cloned fresh)
account     <32 hex>
state store <cloudflare <worker name>[ on <domain>] | local>

+ create   <fqn>  <resource type>
    <property path>: <value>
~ update   <fqn>  <resource type>
    <property path>: <old value> -> <new value>
± replace  <fqn>  <resource type>  (deletes the old one)
- delete   <fqn>  <resource type>
= noop     <fqn>  <resource type>
λ run      <fqn>  <action type>

summary     create <n>, update <n>, replace <n>, delete <n>, run <n>, unchanged <n>
destroys    no | yes (<n>): apply needs --allow-destroy

PLAN CODE: XXXX-XXXX-XXXX
```

The last line is either `PLAN CODE: XXXX-XXXX-XXXX` followed by one line giving the command to run, or
`NO PLAN CODE: <reason>` (no account pin, a login method or team domain the stack
needs is missing, a value the guard cannot hash; each reason names the file or setting to fix). With `--json`, stdout is
one JSON object and nothing else:
`{ "v": 1, "stack", "stage", "commit", "account", "code": "XXXX-XXXX-XXXX" | null, "noCodeReason": string | null,
"summary": { "create", "update", "adopted", "replace", "delete", "orphaned", "run", "noop" }, "destroys": number,
"plan": <the canonical plan document> }`.

`infra:apply`, on success (stdout):

```
infra:apply stack <id>  stage prod
commit      <40 hex>  (origin/main)
account     <32 hex>
lock        taken <lock id>
plan code   XXXX-XXXX-XXXX matches
export      r2://<bucket>/<key>
apply       done
re-plan     empty
lock        released
DONE: applied XXXX-XXXX-XXXX at <40 hex>
```

`infra:drift` prints one line per resource (`in sync`, `drifted`, `missing`, `not checked: <reason>`) and one line per
pending change, then `IN SYNC` or `DRIFT: <n> pending, <n> drifted, <n> missing, <n> unstable`.

### The plan code: exact derivation

1. **The plan document** (version 1) is built from the `StackPlan` that will be applied:
   - `resources`: every node of `plan.resources` and `plan.deletions`, sorted by `fqn`, each as
     `{ fqn, type, action, mode, props, prior, bindings, downstream, renamedFrom, deleteFirst }`, where `action` is the
     engine's (`create`, `update`, `adopted`, `replace`, `noop`, `delete`, `orphaned`); `mode` is the provider mode or
     `null`; `props` is the desired properties (absent for a deletion); `prior` is `null` or
     `{ instanceId, status, props }` from the persisted row (never `attr`); `bindings` is `[{ sid, action }]` sorted by
     `sid`; `downstream` and `renamedFrom` are sorted, de-duplicated arrays; `deleteFirst` is a boolean (false except on
     a replace that deletes first).
   - `actions`: every node of `plan.actions` and `plan.actionDeletions`, sorted by `fqn`, as `{ fqn, type, action, input }`.
   - `output`: the plan's stack output; `destroy`: `plan.destroy === true`; `v`: 1.
2. **Values are normalised** before hashing: `Redacted` becomes `{"$redacted":true}` (its value is never read); an
   unresolved `Output` expression becomes `{"$afterApply":true}`; an Effect or function becomes `{"$computed":true}`;
   `undefined` is dropped from objects and becomes `{"$undefined":true}` in arrays; `-0` becomes `0`; a `bigint` becomes
   `{"$bigint":"<decimal>"}`; a `Date` becomes `{"$date":"<ISO 8601>"}`; a `URL` becomes `{"$url":"<href>"}`; a
   `Uint8Array` becomes `{"$bytes":"<base64>"}`. Anything else that is not plain data (another class instance, a
   non-finite number, a cycle, nesting deeper than 64, a document over 8 MiB) is not hashed: the plan prints
   `NO PLAN CODE: <path> is <what>` and apply refuses. Strings are hashed as they are, with no Unicode normalisation.
3. **The hash input** is the canonical JSON of
   `{ v: 1, stack, stage, commit, account, stateStore, tools, plan }`, where `commit` is the 40-character `HEAD`,
   `account` is `CLOUDFLARE_ACCOUNT_ID`, `stateStore` is `{ backend, workerName?, domain? }` from `service.yaml`, and
   `tools` is `{ alchemy, cloudflare }`, the versions read from the installed packages' `package.json`.
4. **Canonical JSON:** objects with keys sorted by UTF-16 code unit (JavaScript's default sort), no whitespace,
   strings and numbers exactly as `JSON.stringify` writes them, arrays in the order step 1 fixed.
5. **The hash:** SHA-256 over the UTF-8 bytes of `secretcity-kit/plan-code/v1\n` followed by the canonical JSON.
6. **The code:** the first 55 bits of the digest (the first 7 bytes, shifted right by one bit), written most significant
   first as 11 symbols of the alphabet below, then one check symbol computed with the Luhn mod N algorithm (N = 32) over
   those 11 symbols. Printed as three groups of four joined by `-`: `XXXX-XXXX-XXXX`.
7. **The alphabet** is Crockford's base 32: `0123456789ABCDEFGHJKMNPQRSTVWXYZ`. It leaves out `I`, `L`, `O` and `U`, so
   no letter can be read as `1` or `0`, and every symbol has one clear name when read aloud. The check symbol lets apply
   tell a mistyped code ("this is not a code the plan could print; check for a typo") from a real plan change, and
   catches every single-symbol mistake.
8. **Accepted input** on `infra:apply`: exactly `XXXX-XXXX-XXXX` (14 characters, hyphen-minus U+002D at positions 5 and 10) or the 12 symbols with no hyphens. Lowercase letters are accepted and read as uppercase, because the alphabet has
   no lowercase lookalike (`i`, `l`, `o` and `u` are refused like their capitals). Nothing else is normalised: no
   Crockford substitution of `O` for `0` or `I` for `1`, no trimming. The argument is refused before any other work if
   it is longer than 64 bytes.

Worked example (the builder pins it as a test vector). With `stack` `example-app`, `stage` `prod`, `commit`
`0123456789abcdef0123456789abcdef01234567`, `account` `0123456789abcdef0123456789abcdef`, `stateStore`
`{ backend: "cloudflare", workerName: "alchemy-state-store" }`, `tools` `{ alchemy: "2.0.0-beta.85", cloudflare:
"2.0.0-beta.85" }` and the empty plan `{ v: 1, resources: [], actions: [], output: null, destroy: false }`, the
canonical JSON is

```
{"account":"0123456789abcdef0123456789abcdef","commit":"0123456789abcdef0123456789abcdef01234567","plan":{"actions":[],"destroy":false,"output":null,"resources":[],"v":1},"stack":"example-app","stage":"prod","stateStore":{"backend":"cloudflare","workerName":"alchemy-state-store"},"tools":{"alchemy":"2.0.0-beta.85","cloudflare":"2.0.0-beta.85"},"v":1}
```

its SHA-256 (with the prefix line) is `7e7a30ca7dd4367799c24ad100899a779f2692b619db38c2418a1a4f6efdfbf2`, and the code is
`FSX3-1JKX-TGVQ`. The same input with `stage` `pr-1` gives `JFHX-HSKM-WXF1`; with the commit's first character `1`
instead of `0` it gives `XYH7-P7S3-3JX0`.

The code is a fingerprint, not a secret and not a signature. 55 bits make an accidental match between two different
plans negligible; someone who controls both the repository and the account could search for two plans with one code
(about 2^28 tries each side), but that person can already change production without the guard.

Exported for other packages (from `tooling/kit/plan-code.mjs`): `planDocument(stackPlan)`, `canonicalJson(value)`,
`planCode(input)` returning `XXXX-XXXX-XXXX`, and `parsePlanCode(text)` returning `{ code }` or `{ problem }`.

### The state export

- **Where:** the retained export bucket that `vp run state:bootstrap` creates outside every app stack (the state-store
  package, branch `infra/state-store`). The guard takes its name from that package's exported helper and never creates
  it; a missing bucket is a refusal. The per-stack `StateExports` bucket in today's `alchemy.run.ts:124-126` is that
  package's to retire.
- **Key:** `state/<stack>/<stage>/<UTC time>_<code>_<commit 12>.json`, with the time as `YYYY-MM-DDTHH-MM-SSZ` and the
  code without hyphens, for example `state/example-app/prod/2026-12-03T02-15-00Z_FSX31JKXTGVQ_0123456789ab.json`.
- **Content:** one JSON document `{ v: 1, stack, stage, commit, code, takenAt, resources: [...rows sorted by fqn],
  output }`, every row read through the stack's `State` service and encoded with Alchemy's `encodeState` so it can be
  restored. The first apply of a stack writes an export with no rows, so every apply has one.
- **How:** an R2 S3-compatible `PutObject` to `https://<account>.r2.cloudflarestorage.com` with `If-None-Match: *` (an
  export never overwrites another) and metadata `sha256`, `commit`, `code`; then `HeadObject` must show the same length
  and `sha256`. The document goes from memory to the bucket: never to disk, a log or the terminal. It holds decrypted
  state, so the bucket stays private.
- **S3 credentials** are derived from `CLOUDFLARE_API_TOKEN` in memory, as Cloudflare documents: the access key id is
  the token's id (from the token verify endpoint) and the secret is the SHA-256 of the token. Neither is printed,
  written or passed on a command line. The token needs no permission beyond the existing "Workers R2 Storage: Edit".

### The lock

- **Why:** the Cloudflare store has none (finding 1).
- **Mechanism:** one object per stack and stage in the retained export bucket, `locks/<stack>/<stage>.json`, created with
  an S3 `PutObject` carrying `If-None-Match: *`. R2 evaluates that atomically: of two concurrent creates, at most one
  succeeds and the other gets `412 PreconditionFailed`
  (https://developers.cloudflare.com/r2/reference/consistency/#conditional-writes). The same lock covers
  `backend: local` stacks.
- **Holder identity:** the object's body is `{ v: 1, lockId, stack, stage, commit, code, host, user, pid, acquiredAt }`.
  `lockId` is 128 random bits as 32 lowercase hex characters, printed by apply and by every refusal that meets the lock.
  `host` and `user` come from the operating system; they identify the machine and account name, nothing more.
- **Heartbeat:** while it holds the lock, apply rewrites the object every 20 seconds with `If-Match: <last ETag>`. A
  `412` means someone else changed or removed it: the lock is lost. If no heartbeat has been confirmed for 90 seconds,
  apply treats the lock as lost too.
- **Lock lost:** apply interrupts the Alchemy apply at once, skips the re-plan, does not try to release, and exits 5 with
  `INCOMPLETE: the lock was lost`.
- **Timeout and staleness:** there is no automatic takeover, ever: Alchemy's writes cannot be fenced, so a paused holder
  that wakes up after a takeover would write over the new holder. A lock whose last heartbeat (the object's R2
  `Last-Modified`, compared with the R2 response's `Date`, so no local clock is trusted) is more than 120 seconds old is
  reported as "stale: the holder seems to have stopped".
- **Release:** after the re-plan, apply reads the object, checks that `lockId` is its own, and deletes it. (R2 does not
  take conditions on `DeleteObject`; the read-then-delete gap is safe because only a person can remove a lock someone
  else holds, and `infra:unlock` refuses a live one.)
- **Clearing a stale lock is a person's step:** `vp run infra:unlock -- <lock id>`. It refuses without a terminal, in
  CI or under an agent (the same checks as apply), refuses if the id does not match the lock, and refuses if the last
  heartbeat is less than 120 seconds old. There is no `--force`. Before clearing, the person checks the holder printed in
  the refusal is not running. Agents never run it; it belongs on the same owner-only list as `infra:apply`.
- `infra:plan` and `infra:drift` read the lock object but never take it: plan notes "an apply is in progress, this plan
  may be stale"; drift exits 4 with "apply in progress".

## States and failure cases

`infra:apply` runs these steps in order. "Released" means the lock is deleted after the `lockId` check.

| #   | Step                                                                                                                                                                                                      | On failure                                                                                                                                                                                                 | Exit | Account changed? | Lock      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------- | --------- |
| 1   | Parse arguments: exactly one code, optionally `--allow-destroy`; `parsePlanCode`                                                                                                                          | `STOP: <problem>`                                                                                                                                                                                          | 2    | no               | none      |
| 2   | Environment: no CI marker, no agent marker, stdin and stdout are terminals, no `CLOUDFLARE_API_KEY` or `CLOUDFLARE_EMAIL`                                                                                 | `STOP` naming the variable or the missing terminal                                                                                                                                                         | 3    | no               | none      |
| 3   | Repository: a fresh clone of the recorded remote at the fetched tip of the branch (see "A fresh clone"), `HEAD` equal to `ls-remote`, frozen install in the clone                                         | `STOP` naming the check and the files or commits                                                                                                                                                           | 3    | no               | none      |
| 4   | Settings and credentials: `service.yaml` valid; stage `prod`; `cloudflare.accountId` set and equal to `CLOUDFLARE_ACCOUNT_ID`; the token reads that account; installed Alchemy versions equal the catalog | `STOP`                                                                                                                                                                                                     | 3    | no               | none      |
| 5   | State store and bucket: the state-store package's check says `current`; the retained bucket exists                                                                                                        | `STOP: run vp run state:bootstrap`                                                                                                                                                                         | 3    | no               | none      |
| 6   | Take the lock                                                                                                                                                                                             | held: `STOP` with the holder, its age and whether it looks stale; other error: `STOP`                                                                                                                      | 3    | no               | not taken |
| 7   | Plan in-process (`CI=true`, `updateStateStore: false`, `adopt: false`)                                                                                                                                    | `STOP: could not plan`                                                                                                                                                                                     | 3    | no               | released  |
| 8   | Build the document; compute the code; compare                                                                                                                                                             | not hashable, or a different code: print the fresh plan and its code, `STOP: the plan changed since you reviewed it` (or "not a code the plan could print" when the check symbol fails at step 1)          | 3    | no               | released  |
| 9   | Destroy check                                                                                                                                                                                             | destroys without `--allow-destroy`, or `--allow-destroy` with nothing to destroy: `STOP`                                                                                                                   | 3    | no               | released  |
| 10  | Nothing to change (only `noop`)                                                                                                                                                                           | `DONE: nothing to apply`                                                                                                                                                                                   | 0    | no               | released  |
| 11  | Export                                                                                                                                                                                                    | put or verify fails, or the key exists: `STOP: the state export failed; nothing was applied`                                                                                                               | 3    | no               | released  |
| 11a | Tell the parent the apply is starting (`applying`), and wait a few seconds for its reply                                                                                                                  | no reply, closed channel, send error, no way to send: `STOP: the parent process could not be told the apply is starting ...; nothing was applied`. A signal or lost lock during the wait: `STOP`, the same | 3    | no               | released  |
| 12  | Apply the same `StackPlan`                                                                                                                                                                                | `INCOMPLETE: the apply failed after the export <key>`; next steps: `vp run infra:drift`, then a new plan                                                                                                   | 5    | maybe            | released  |
| 13  | Re-plan in a fresh build at the same commit                                                                                                                                                               | not empty: print it, `INCOMPLETE: applied, but the re-plan is not empty`; error: `INCOMPLETE: applied, could not confirm`                                                                                  | 5    | yes              | released  |
| 14  | Release the lock                                                                                                                                                                                          | `INCOMPLETE: applied and confirmed, but the lock was not released`, with the unlock command                                                                                                                | 5    | yes              | left      |
| 15  | Report                                                                                                                                                                                                    | `DONE: applied <code> at <commit>`                                                                                                                                                                         | 0    | yes              | released  |

Across steps 7 to 14, a lost lock means: interrupt, no re-plan, no release, exit 5.

The failures the brief names, worked through:

- **Export succeeds, apply fails half way.** Some resources are written, others not; Alchemy records each in-flight row
  as `creating` or `updating`. The export taken at step 11 is the state just before. Apply releases the lock and exits 5.
  The person runs `vp run infra:drift` (which reports the unstable rows), then `vp run infra:plan` for a new code: the
  state has changed, so the old code no longer matches, and the next apply resumes from the recorded rows.
- **Apply succeeds, re-plan is not empty.** A provider reports a difference that the apply did not remove, or something
  else changed the account meanwhile. Apply prints the re-plan and exits 5. Nothing is retried automatically, and there
  is no allowlist of "expected" differences: a resource that always shows a change is a bug to report upstream.
- **Lock lost.** Someone cleared the lock, or heartbeats failed for 90 seconds. Apply stops the Alchemy apply at the next
  interruption point, does not release (the lock is no longer its own) and exits 5. The person waits for any other
  holder to finish, then runs `infra:drift` and plans again.
- **The process is killed** (SIGKILL, power) at any step after 6: the lock stays and its heartbeat stops, whatever the
  exit code (3 before the apply began, 5 after). After 120 seconds `infra:plan` and `infra:apply` call it stale and print
  the unlock command; a person decides. A closed terminal is not this case: it is SIGHUP, below.
- **Signals.** The first SIGINT (Ctrl-C), SIGTERM or SIGHUP starts an orderly stop: before step 12 the engine releases
  the lock and exits 3; during step 12 it interrupts Alchemy, releases and exits 5. A closing terminal or a shutdown
  sends SIGHUP or SIGTERM to every process of the job, and the parent passes it on again, so a repeat of SIGTERM or
  SIGHUP while the stop runs is ignored. Only a second SIGINT (Ctrl-C twice) leaves at once, and leaves the lock. The
  handlers are removed only after the lock release. Before it applies, the engine sends
  `applying` over the channel and waits (a few seconds) for the parent to reply; the parent records it first. The engine
  refuses, with exit 3, the lock released and nothing applied, when the channel is closed, the send fails, no reply comes
  or it has no way to send. So an engine whose parent has gone never applies. If the engine ends unexpectedly before
  that, the parent says "STOPPED before anything was applied" (exit 3); after it, any end other than 0 and 5 (a signal,
  SIGKILL, exit 130, exit 1) is worded "INCOMPLETE ... check with infra:drift" and says whether the lock may remain and
  how to clear it (`infra:unlock -- <id>`; stale after 120 seconds). Once the parent has recorded
  and replied, the engine finishes on its own, prints its report to the inherited terminal, and releases or names its
  lock. After `applying` the parent passes through 0, 5, 130 (worded INCOMPLETE) and the engine's own 3 (a signal or lost lock during the
  wait for the reply, nothing applied), and maps any other exit to 5 INCOMPLETE; the engine never exits 3 once it has
  entered the apply phase. Any error that is not a refusal, once the apply
  began, is exit 5 INCOMPLETE too, and the lock release and handler removal run whatever else fails.

`infra:plan` states: read settings, read the account and lock (read-only), plan, print. Any failure before printing is
exit 3. It never takes the lock and never writes to the account, the state store, the bucket or the repository.

`infra:drift` states: plan the commit of the fresh clone (pending changes), then run Alchemy's drift scan (cloud against the
stack's record). Exit 4 when the plan has any change, any resource is `drifted` or `missing`, any persisted row is not
`created` or `updated` ("unstable", an interrupted apply), or an apply holds the lock. A resource whose provider cannot
be read is listed as `not checked` and does not fail the check. Like the plan it runs from a fresh clone of the
branch tip, so a checkout that differs from it changes nothing.

## Must refuse

Each case names the input that shows it. "Refuse" means the stated exit code, the account untouched, and no lock left.

**The code argument** (exit 2 unless stated; tested with every input below)

| Case               | Input                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| empty              | `''`                                                                                                                         |
| missing            | no argument                                                                                                                  |
| too short          | `FSX3-1JKX-TGV`                                                                                                              |
| too long           | `FSX3-1JKX-TGVQ0`, `FSX31JKXTGVQ0`                                                                                           |
| oversized          | 10 000 × `A`; a 65-byte argument (refused before parsing)                                                                    |
| two codes          | `FSX3-1JKX-TGVQ JFHX-HSKM-WXF1` (two arguments, or one argument with a space)                                                |
| wrong grouping     | `FSX-31JKX-TGVQ`, `FSX31JKX-TGVQ`, `FSX3--1JKX-TGVQ`, `-FSX31JKXTGVQ`                                                        |
| excluded letters   | `FSX3-1JKX-TGVO` (O), `FSX3-IJKX-TGVQ` (I), `FSX3-1JKL-TGVQ` (L), `FSX3-1JKX-TUVQ` (U), and their lowercase forms            |
| lookalike letters  | Cyrillic `Ѕ` U+0405 for `S`, Cyrillic `Х` U+0425 for `X`, Greek `Τ` U+03A4 for `T`, fullwidth `ＦＳＸ３` U+FF26…             |
| lookalike digits   | fullwidth `１` U+FF11, Arabic-Indic `٣` U+0663, mathematical `𝟏` U+1D7CF                                                     |
| lookalike hyphens  | en dash U+2013, em dash U+2014, minus U+2212, hyphen U+2010, non-breaking hyphen U+2011, soft hyphen U+00AD                  |
| whitespace         | leading or trailing space, tab, newline, carriage return, no-break space U+00A0, ideographic space U+3000                    |
| format characters  | zero-width space U+200B, zero-width joiner U+200D, byte order mark U+FEFF, right-to-left override U+202E, word joiner U+2060 |
| control characters | `\x00`, `\x1b[2K`, `\x7f` inside or around the code                                                                          |
| bad check symbol   | `FSX3-1JKX-TGVR` (refused at parsing: "not a code the plan could print; check for a typo")                                   |
| flag lookalikes    | `--allow_destroy`, `--allow-destroy=yes`, `--allow-destroy` twice, `--yes`, `--force`, `--stage pr-1`                        |

**The plan and the code** (exit 3)

| Case                                | Input                                                                                                                                |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| wrong code                          | a valid code for any other plan, e.g. `JFHX-HSKM-WXF1` when the fresh plan is `FSX3-1JKX-TGVQ`                                       |
| code from another stage             | the code of the same plan computed with stage `pr-1`                                                                                 |
| code from another commit            | the code of the same plan computed at the previous commit of `main`                                                                  |
| code from another account           | the code of the same plan computed with another account id                                                                           |
| code from another tool version      | the code computed with `tools.alchemy` `2.0.0-beta.86`                                                                               |
| plan changed between plan and apply | the state store gains, loses or changes a row (another resource's props, a status `updating`) between `infra:plan` and `infra:apply` |
| unhashable plan                     | a prop holding a class instance, `NaN`, `Infinity`, a cycle, 65 levels of nesting, a 9 MiB string                                    |
| destroys without the flag           | a plan with a `delete`, `orphaned` or `replace` row, or `plan.destroy`; run without `--allow-destroy`                                |
| flag without destroys               | `--allow-destroy` on a plan with no `delete`, `orphaned` or `replace` row                                                            |

**The repository** (exit 3; tested against real temporary git repositories). The commands run from a fresh clone, so
the cases a working copy could hold (dirty, untracked, hidden, ahead, behind, diverged, a wrong or rewritten origin)
are not checks any more; each is a test that the setting or state has no effect on what is applied (see "A fresh clone").

| Case                    | Input                                                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| fetch fails             | the recorded remote cannot be fetched (no network, no access, no branch): refused, naming `gh auth login`                         |
| fetch and ls-remote     | the fetched commit and `ls-remote` of the recorded URL disagree: refused                                                          |
| moved                   | the branch moves after the clone (before the install ends, or before the engine starts): refused                                  |
| unsupported remote      | a local path, a `file:` URL, `http:`, another host over https, an address with credentials in it: refused before anything is made |
| local state             | `alchemy.stateStore.backend: local`: refused, naming the shared store                                                             |
| no guard in the branch  | the clone has no `tooling/kit/infra.mjs`: refused                                                                                 |
| failure after the clone | every refusal and failure after the folder is made removes it                                                                     |

**Decided: a detached `HEAD` at the right commit is accepted.** The guard binds the commit, not a branch name: if
`HEAD`'s 40-character id equals `origin/main` after the fetch, the branch label adds nothing, and a person checking out
the exact merge commit is doing the safe thing. The test proves acceptance as a positive case.

**The environment** (exit 3)

| Case                 | Input                                                                                                                                                                                               |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI set               | `CI=true`, `CI=1`, `CI=false`, `CI=` with any non-empty value; also `GITHUB_ACTIONS`, `GITLAB_CI`, `BUILDKITE`, `CIRCLECI`, `JENKINS_URL`, `TRAVIS`, `TF_BUILD`, `CODEBUILD_BUILD_ID`, `WORKERS_CI` |
| agent markers        | any variable Alchemy's agent check reads (`alchemy/src/Util/interactive.ts:31-63`), such as `CLAUDECODE`, `CODEX_CLI`, `CURSOR_AGENT`, `AI_AGENT`                                                   |
| no terminal          | stdin or stdout is a pipe or file (`echo FSX3-1JKX-TGVQ                                                                                                                                             | …`, `… > out.txt`) |
| another account      | `CLOUDFLARE_ACCOUNT_ID` differs from `service.yaml` `cloudflare.accountId`; or the pin is empty; or the token cannot read the pinned account                                                        |
| global key           | `CLOUDFLARE_API_KEY` or `CLOUDFLARE_EMAIL` set (they would be used if the token were missing)                                                                                                       |
| malformed account id | 31 or 33 characters, uppercase hex, surrounding spaces in `.env`                                                                                                                                    |
| tool mismatch        | the installed `alchemy` or `@alchemy.run/cloudflare` version differs from the catalog pin                                                                                                           |

Decided: **apply refuses whenever `CI` (or another CI marker) is set to anything, even `false`.** The guard's purpose is
that a person, not a runner, applies production; a CI variable in the environment is evidence of a runner, and the
person can unset it. Inside, the guard sets `CI=true` for Alchemy's configuration on purpose (finding 3), which is a
different thing from the caller's environment. The environment and terminal checks are advisory against a determined
agent, which can change its own environment; the enforcing guard for agents is the permission rules that refuse
`infra:apply` and `infra:unlock` outright.

**The account and state** (exit 3)

| Case                      | Input                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| export fails              | the S3 `PutObject` returns 403, 5xx or times out; `HeadObject` shows another length or `sha256`; the key already exists (`412`) |
| no export bucket          | the retained bucket does not exist                                                                                              |
| store missing or outdated | the state-store check says `missing` or `outdated` (the guard never bootstraps or upgrades)                                     |
| concurrent apply          | a second `infra:apply` while the first holds the lock (two real processes against a conditional-write fake)                     |
| stale lock                | a lock with no heartbeat for 10 minutes: still refused, with the unlock command                                                 |
| lock not ours on release  | the lock object's `lockId` differs at step 14: not deleted, exit 5                                                              |
| unlock of a live lock     | `infra:unlock` with the right id while heartbeats are fresh                                                                     |
| unlock with the wrong id  | `infra:unlock -- 00000000000000000000000000000000`                                                                              |

## Oracle

Each property quotes its line from the contract (`PLAN.md` section 6, the guarded production path row, unless noted)
and names the test that carries it. Tests sit beside the code in `tooling/kit/`; nothing touches a live account (Alchemy
runs against in-memory state and a test provider; R2 and git run against fakes or temporary repositories).

| Property                               | Contract line                                                                                                    | Check                                                                                                                                                                                  | Test                                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Plan forces CI                         | "`vp run infra:plan` (forces `CI=true`, …)"                                                                      | with `CI` unset in the caller, the Alchemy configuration the planner builds reads `CI` as true; a missing store makes plan fail, never deploy                                          | `infra-plan.test.mjs` "forces CI for Alchemy"           |
| Plan never creates the store           | "the store is never created by `plan`, `dev` or `check`" (state-store row)                                       | a recording `State` and provider see zero writes from plan and drift; the provisioning path is never entered                                                                           | `infra-readonly.test.mjs`                               |
| The code covers plan, commit and stage | "prints the plan and a 12-character plan code from a hash of the plan, the commit and the stage"                 | changing any one field of the hash input changes the code; the worked example gives `FSX3-1JKX-TGVQ`, `JFHX-HSKM-WXF1`, `XYH7-P7S3-3JX0`                                               | `plan-code.test.mjs` "vectors" and "each input matters" |
| The code is deterministic              | same line                                                                                                        | two plans of the same stack and state give byte-identical documents; key order, row order, insertion order, locale (`LANG=tr_TR`) and time zone do not change the code                 | `plan-code.test.mjs` "determinism"                      |
| The code reads cleanly                 | same line                                                                                                        | every printed code matches `^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$`; every single-symbol change fails the check symbol                                    | `plan-code.test.mjs` "alphabet" and "check symbol"      |
| Code input is strict                   | same line, and "tests for each refusal path"                                                                     | every input in "The code argument" table is refused with exit 2                                                                                                                        | `plan-code.test.mjs` "parse refuses" (table-driven)     |
| A person runs apply                    | "`vp run infra:apply <code>` (run only by a person: …)"; section 4: "Production applies stay the owner's step."  | CI markers, agent markers and missing terminals refuse                                                                                                                                 | `infra-guard.test.mjs` "environment"                    |
| A clone of the recorded branch tip     | "requires a clean tree at `origin/main`"                                                                         | a fresh clone of the recorded remote at the fetched tip, with a clean git environment; the person's `.env` credentials reach the engine, and nothing else of the checkout's state does | `infra-git.test.mjs`                                    |
| Re-plan and compare                    | "re-plans and refuses a different code"                                                                          | each case in the plan table refuses at step 8 with the fresh code printed, and apply is never called                                                                                   | `infra-apply.test.mjs` "code mismatch"                  |
| Destroys need the flag                 | "refuses destroys without `--allow-destroy`"                                                                     | `delete`, `orphaned`, `replace` and `destroy` plans refuse without the flag; a plan without destroys refuses the flag                                                                  | `infra-apply.test.mjs` "destroy"                        |
| Export before apply                    | "exports state to the retained bucket"                                                                           | the fake bucket holds the export, with the frozen key and metadata, before the first provider call; an export failure means zero provider calls                                        | `infra-export.test.mjs`, `infra-apply.test.mjs` "order" |
| Apply what was checked                 | "re-plans and refuses a different code"                                                                          | the `StackPlan` passed to `Alchemist.apply` is the same object the code was computed from                                                                                              | `infra-apply.test.mjs` "same plan"                      |
| Empty re-plan                          | "applies, then requires an empty re-plan"                                                                        | a provider that keeps reporting a change makes apply exit 5 with the re-plan printed                                                                                                   | `infra-apply.test.mjs` "re-plan"                        |
| Drift is read-only and fails on drift  | "`vp run infra:drift` (read-only plan that exits non-zero on drift)"                                             | zero writes (recording `State`); exit 4 for a pending change, a drifted, a missing and an unstable row, and while the lock is held; exit 0 when all are in sync                        | `infra-drift.test.mjs`, `infra-readonly.test.mjs`       |
| Concurrent applies are excluded        | "find out and document whether the state store locks against two concurrent applies (add a lock if it does not)" | two processes race for the lock against a fake with R2's conditional semantics: exactly one proceeds; heartbeat `412` interrupts the holder; unlock refuses live and mismatched locks  | `infra-lock.test.mjs`                                   |
| Every refusal is tested                | "tests for each refusal path"                                                                                    | every row of every "Must refuse" table has a test case by name; a meta-test fails if a `STOP` reason in the code has no case                                                           | `infra-guard.test.mjs` "every refusal has a case"       |
| No secret leaves memory                | `AGENTS.md`: "No secret goes in the repository …"; the hard limits                                               | with a sentinel token, no stdout, stderr, export key, lock body or thrown message contains it or its SHA-256                                                                           | `infra-guard.test.mjs` "no secret in output"            |

The live checks that need the owner's account (after the state stores are bootstrapped): run `vp run infra:plan` twice
in a row with `CI=true` and see the same code; `reviewer-adversarial` attacks the guard on the pull request.

## Amendment: fixed stacks, and `ALCHEMY_DEV` (added in the build)

- **Stacks are a fixed list in code** (`tooling/kit/infra-stacks.mjs`), chosen with `--stack <key>` on all four commands: `app` (folder `.`, ref `origin/main`, the stack name from `service.yaml` `id`) and `reference` (folder `apps/reference`, ref `origin/release`, stack name `secretcity-dev-kit-reference`). Nothing a branch holds adds a key. The checkout rule, the fetch and the `ls-remote` agreement use the stack's branch, not always `main`. The stack file must name itself with the stack's name, or the command stops.
- **The stack's folder is in the plan code** for every stack that is not in the repository root: the canonical JSON gains `"folder": "apps/reference"`. For the app (`"."`) the key is left out, so the three vectors above are unchanged. The stack name is in the hash for every stack.
- **`infra:apply` refuses when `ALCHEMY_DEV` is set to anything, even empty**, before anything is read, with the other environment refusals.

- **One repository record per stack.** `state:bootstrap` writes `meta/repository/<stack name>.json` for the app and, in a clone that has `apps/reference`, for `secretcity-dev-kit-reference`, each with `If-None-Match: *`. `infra:apply` reads the record under the name of the stack it was asked to apply, so a missing or different record for one stack refuses that stack only. The two records name the same repository, but nothing is shared between them.
- **Destructive migrations** (`tooling/kit/migration-check.mjs`). When a plan creates, updates or replaces a D1 database, `infra:apply` reads every `.sql` file in the stack folder's `migrations/`, turns each comment into one space (strings stay as they are), splits on `;` outside strings and comments, and flags `DROP TABLE`, `DROP COLUMN`, `DROP INDEX`, `DROP VIEW`, `DROP TRIGGER`, `ALTER TABLE ... RENAME`, `REPLACE INTO`, `INSERT OR REPLACE`, and a `DELETE` or `UPDATE` (found anywhere in a statement outside quotes and comments, including after a `WITH` clause) that has no `WHERE` at the top level of that same statement. A `CREATE TRIGGER ... BEGIN ... END` is one unit and the statements inside are judged one by one. Known limit: a `WHERE` that is always true (`WHERE 1`) counts as a `WHERE`; the typed `yes` exists for what the matcher cannot know, and a person reads the migrations. Flagged statements are listed and need a separate typed `yes` before the typed stage name; anything else stops before the export. A file applied long ago is still read, so the question returns whenever a plan touches a database while such a statement is in the folder.

- **The reference stack is public.** Its plan does not ask for `access.teamDomain`, `access.adminEmails`, the Zero Trust organisation, a login method or the WARP check; the app stack still fails closed on all of them.

## A fresh clone (round 3)

**Why.** Rounds 1 and 2 of the review each found a new way to make a working copy look clean while it held something
else: a rewritten URL, a filter, a replace ref, a file monitor, a hooks folder, a programme named in `core.sshCommand`,
a git directory chosen by an environment variable. Every fix added a check, and every check was one more thing the
working copy could answer wrongly. The guard stops asking. `infra:plan`, `infra:apply` and `infra:drift`, for the
`prod` stage, run in a fresh clone of the recorded remote at the fetched tip of the stack's branch (`main`, or `release`
for the reference stack), in a new temporary folder made with `mkdtemp`, removed afterwards on success and on every
failure. The plan runs from a clone too, so its code describes the branch and matches the apply's re-plan.

**What the person's checkout still supplies:** the plan code, the typed answers, the credentials from `.env`, and the
`service.yaml` that names the repository (it is checked against the retained bucket's record). It is trusted only as stated below (its guard half, `vp` and `node_modules`); its state is not used. A note
says when it differs from the commit that was cloned.

**How.**

1. The parent (the person's `infra.mjs`) checks the account, the store and the record, then makes the clone:
   `git init`, `git fetch --depth=1` of the recorded URL for `refs/heads/<branch>`, `ls-remote` of the same URL (the two
   commits must agree), and a detached checkout.
2. `vp install --frozen-lockfile --ignore-scripts` runs in the clone. Rehearsed on a clone with the stack-load, build and
   engine tests: no dependency build was needed, so the scripts stay off.
3. The parent checks the clone again (`HEAD` is the fetched commit and `ls-remote` still reports it), then starts the
   clone's own `tooling/kit/infra.mjs` as `plan-engine`, `drift-engine` or `apply-engine`, with the clone as its folder,
   so the guard code, the stack file and Alchemy are all the branch's. The engine plans, takes the lock, compares,
   exports and applies from the clone. A branch without the guard has nothing to run: refused.
4. The stage name and the migration `yes` are typed at the parent's terminal. The engine sends the question over the
   process channel and receives the answer. **The channel is not authentication:** any process that can open one could
   start an engine, which then makes every check of its own and still needs a terminal. It is an arrangement for
   prompts, not a lock.
5. Every guard git command runs with `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `--no-replace-objects`,
   `core.hooksPath=/dev/null`, `core.fsmonitor=false`, `core.attributesFile=/dev/null`,
   `core.excludesFile=/dev/null`, `protocol.file.allow=never`, `gc.auto=0` and `maintenance.auto=false`, and every
   `GIT_*` variable removed from its environment except the guard's own five: `GIT_CONFIG_GLOBAL=/dev/null`,
   `GIT_CONFIG_NOSYSTEM=1`, `GIT_NO_REPLACE_OBJECTS=1`, `GIT_TERMINAL_PROMPT=0` and `GIT_PAGER=cat` (`SSH_ASKPASS` is
   removed too). `HOME` and `XDG_CONFIG_HOME` are kept, because ssh and `gh` read the person's sign-in from them. The commands that touch the remote add one fixed credential helper, as separate arguments
   and never through a shell: `-c credential.helper= -c 'credential.https://github.com.helper=!gh auth git-credential'`.
   So the supported remotes are `https://github.com/...` (signed in with `gh auth login`) and ssh addresses through the
   person's own `~/.ssh`. Any other form is refused with a message that says so.

**Trusted, stated honestly.** The checkout's own guard half (`tooling/kit/infra.mjs` and what it imports), its `vp` and its
`node_modules` are trusted, like the person's ssh setup and `gh` sign-in: whoever can write the checkout already runs code
the moment they run `vp run`. What the design removes is the need to trust the checkout's _state_ (its git configuration,
its index, its refs, its files), not the programmes the person chose to start. To keep that narrow, the checkout's
`node_modules/.bin` is taken off `PATH` for the frozen install and for the engine, and the engine gets the clone's
`node_modules/.bin` instead; the person's own installed `vp` runs the install.

**Where the clone lives.** Node finds a module a program asks for by walking up the parent folders looking for
`node_modules`, so a clone under a shared `/tmp` could load one that anyone planted above it. The clone goes in a folder
only this user can enter, `$XDG_CACHE_HOME/secretcity-kit` or `~/.cache/secretcity-kit` (mode 700, owned by this user,
not a link), and the command refuses when the cache folder itself, or any folder above it (found from its real path), holds a `node_modules`.

**Signals.** From the moment the folder is made until the engine starts, SIGINT, SIGTERM and SIGHUP remove it and leave
(exit 3). While the engine runs, the parent passes SIGTERM and SIGHUP on and ignores Ctrl-C (which reaches the engine
itself), and removes the folder when the engine ends. If the parent goes away while the engine waits for a typed answer,
every waiting question is rejected, so the engine stops and releases the lock.

**The engine checks its own settings.** The engine reads the clone's `service.yaml`, and it refuses `backend: local`
from those settings before it plans, drifts or applies, whatever the person's checkout said.

**The lock is unchanged:** the same retained bucket, the same key per stack and stage (`locks/<stack>/<stage>.json`),
taken by the engine from the clone. It is tested with the clone flow.

**State.** `alchemy.stateStore.backend: local` keeps state in `.alchemy/` beside the checkout. Alchemy 2.0.0-beta.85
resolves that folder against the current directory (its internal `AlchemyContext` carries a `dotAlchemy` path, but
`Alchemist.layer()` takes no option for it and the kit does not build one), so state written from a temporary clone
would vanish. The guarded plan, apply and drift refuse the local backend and name the shared store. The kit's own
`service.yaml` uses the shared store (the `alchemy.stateStore` block is a comment), and the reference stack takes its
state store from the same file, so neither is affected.

**After the engine plans,** the stack file's own record of the `alchemy.stateStore` it read (`stackSettings`, exported by
`alchemy.run.ts`) is compared with the settings the command checked; a difference stops it. A stack file that exports
nothing is refused, naming the export, by the plan, drift and apply engines alike.

**What it no longer checks:** that the person's tree is clean, has no untracked or hidden files, no stat-cache or
filter trickery, no insteadOf rewrite, and that its origin is the recorded one. Those described a working copy that is
not used.

**Command lines.** `vp run` hands a script a leading `--`; the plan, apply and unlock parsers accept one and refuse a
second. Commands printed with a flag use it: `vp run infra:apply -- <code> --allow-destroy --stack reference`.

## Amendment: adopting a 1.x Worker

A Worker `cf deploy` uploaded has no Alchemy tags; `WorkerProvider.read` returns it `Unowned`, and the first 2.0 plan stops with `OwnedBySomeoneElse`. beta.85 offers a global `adopt` build option (`Alchemist/Operations.ts:41,76,81`) and a per-resource `adopt(enabled)` combinator that wins over it (`Plan.ts:1449`, `Resource.ts:124-128`). The engine keeps `adopt: false`; the only way a plan is meant to adopt is the committed field `alchemy.adoptWorker: <id>`, which makes `alchemy.run.ts` pipe the `Web` Worker through `adopt(true)` in production. A resource registered inside a wrapped effect inherits the choice, so the Worker's props effect, both D1 declarations, the Access application and the app's own `infra/app.ts` effect are each pinned to `adopt(false)` (two fences; `adopt-worker-plan.test.mjs` proves it on Alchemy's real planner with the real `Website.Vite`). The guard is `tooling/kit/infra-adopt.mjs`, in `infra:plan` (before the code) and `infra:apply` (before the code is compared):

| Plan adopts                                                                                                               | Field      | Result                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------- |
| nothing                                                                                                                   | any        | goes on; with the field, a note to remove it                                                                   |
| exactly one `Cloudflare.Worker` named `<id>`                                                                              | `<id>`     | goes on; `ADOPTS Worker <id>` printed above the rows                                                           |
| anything, field unset                                                                                                     | unset      | `STOP` (exit 3), nothing changed                                                                               |
| a second row, or a row of another type, or another name                                                                   | `<id>`     | `STOP` (exit 3), nothing changed                                                                               |
| any                                                                                                                       | not `<id>` | the stack file refuses as it loads (null, ~ and an empty value too)                                            |
| a create or replace row with a deferred adoption (Alchemy admits it at apply time; includes an adopted-then-replaced row) | any        | `STOP` (exit 3), nothing changed; for the Worker: apply the change its inputs wait on first, without the field |

The plan code hashes the commit, each node's action and, when true, its deferred adoption, so a different choice is a different code and the apply, which plans the same commit again, makes the same choice. Not covered: a takeover Alchemy reports as plain owned (a provider with no ownership check, such as D1, adopts by name without any flag; that is the engine's behaviour and independent of this field). `infra:drift` does not apply the guard: it never changes anything.

## Out of scope

- Creating or upgrading the state store, and creating the retained export bucket: the state-store package
  (`vp run state:check`, `vp run state:bootstrap`). This package only calls its check and reads the bucket name.
- Making Alchemy own the Worker, removing `KIT_WORKER_ID`, `deployment.json` and the first deploy's second pass: the
  Worker-ownership change. This design assumes one stack plan covers the Worker and its Access application; until that
  change lands, the guard's tests run against a test stack.
- Preview stages in the preview account, their token, their account pin and CI teardown: the CI Previews package.
- Restoring state from an export. The export is written so it can be restored; the restore procedure is a later page.
- The first deploy's interactive help (filling `access.teamDomain` and `access.adminEmails`, turning on the One-time PIN
  login method). Apply changes nothing outside the plan, so these become `NO PLAN CODE` reasons that name the setting or
  dashboard step; the person commits the change or makes it in the dashboard first.
- The person's own ssh setup (`~/.ssh`, `ssh-agent`), the `gh` sign-in and the machine itself: they are trusted. Without the person's global git configuration only github.com over https (through `gh`) and ssh remotes work.
- Code already on `main`, or in its dependencies, that runs inside the guard's own process (the stack file, an Alchemy provider). The guard captures the hash and the terminal reader at load, which stops later imports from swapping them, but it does not hold against hostile code that is already part of the checked-out commit; review and branch protection are what hold there.
- Writers that bypass the guard: a direct `alchemy deploy` or `alchemy destroy` ignores the lock, because Alchemy's
  Cloudflare store has no hook for one. The docs and skills say production changes only through `infra:apply`.
- The integrity of `node_modules` beyond the installed Alchemy versions, and of the machine itself.
- Secret values in the plan: a `Redacted` value is hashed as a placeholder, so changing only a secret's value does not
  change the code. The kit's stack holds no secret today; secrets reach the Worker through `cf workers secrets bulk`.
- The owner-only permission rules on the owner's machine (adding `infra:unlock` beside `infra:apply`): a change to that
  machine's harness, by its own pull request.
- Updating `docs/first-deploy.md`, `docs/state.md` and the `deploy` and `manage-state-and-config` skills is in scope for
  the build on this branch, not for this note.
