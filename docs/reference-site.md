# The reference site

<!-- summary: Public site and how it ships -->

The reference site (`apps/reference`) is the kit's public showcase: every pattern the kit draws, with sample data, plus `/llms.txt`, `/patterns.json` and `/version.json`. It is a static single-page app. It has no sign-in, no database, no secret and no call to any API, so it is safe to be public. It lives in the kit repository and is never copied into an app made from it: `copier.yml` leaves out `apps/reference`, the site's tooling and tests (`tooling/kit/reference-*`) and its release workflow.

This page says how the site is built, how a release reaches it, how it gets its address `kit.secretcity.dev`, and what the owner runs.

## Production account

The reference stack checks the lowercase, 32-character Cloudflare account ID against the SHA-256 digest in `apps/reference/production-account.sha256`. The digest covers the ID as UTF-8 without a newline. Plan, drift, apply and unlock refuse a missing, malformed or mismatched pin. The app stack separately requires `service.yaml` to pin its own `cloudflare.accountId`. Copier omits the reference site and its pin.

Before a first release or a change of account, identify the intended zone owner independently with authenticated `cf`, verify the account and review the fingerprint change by PR. Never substitute the deployment credential as the source of the expected pin. A local edit cannot change the guarded clone of the published release. The owner must also confirm the shared store, private export bucket and repository record for this stack before planning. A successful release workflow only verifies the build.

## What gets deployed

One Cloudflare Worker that serves static assets and runs no code of its own. Its Alchemy stack is `apps/reference/alchemy.run.ts`, separate from the app stack in the repository root:

|            | The app stack (`alchemy.run.ts`)                      | The reference stack (`apps/reference/alchemy.run.ts`)                                     |
| ---------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Stack name | `service.yaml` `id`                                   | `secretcity-dev-kit-reference`, fixed in `apps/reference/stack-settings.ts`               |
| Stages     | `prod`, and `pr-<n>` for Previews                     | `prod` only. Any other stage is refused, so a pull request never deploys it               |
| Worker     | `service.yaml` `id`                                   | `secretcity-dev-kit-reference`                                                            |
| Sign-in    | Cloudflare Access in production                       | None. The site is public                                                                  |
| Resources  | Worker, D1 database, Access application               | The Worker. No database, bucket, KV, queue, secret or Access application, and no bindings |
| State      | The store `service.yaml` `alchemy.stateStore` selects | The same store, selected the same way, under the reference stack's own name               |

The two stacks share nothing but the state store, and each keeps its own state path (`<stack name>/prod`). The reference stack reads `service.yaml` `alchemy.stateStore` with the same function the guarded commands use (`stateStoreFrom` in `tooling/kit/deploy-steps.mjs`), so its state, its export before an apply and its lock are in the store the app uses (`backend: local` included). It never adopts a resource, and the kit's tests (`tooling/kit/reference-stack.test.mjs`) fail if its source gains Access, a D1 database, an R2 bucket, a KV namespace, a queue, a secret, a binding or another stage, or if anything in `apps/reference` reads the Access identity or calls the app's API.

The site's headers are in `apps/reference/public/_headers`: the app's policy (same-origin scripts and styles, no framing, no other origin). The built site loaded on 19 routes, light and dark, under it with no violation. Check it once more in a browser on the first live address.

## Built from the release branch

Workers Builds is not used. The site is built and uploaded by Alchemy, from the machine of the person who applies it, and it is always built from the `release` branch:

1. A release is an annotated tag (`v2.1.1`). After the tag exists, the owner moves the `release` branch to the same commit (see [Releasing a new version](#releasing-a-new-version)). On this personal repository only the owner and collaborators with write access can push to it, and the owner protects the branch so that every move is a fast-forward and the branch cannot be deleted ([Protect the release branch](#protect-the-release-branch)). Nothing builds the site from `main`.
2. `.github/workflows/reference-release.yml` runs when `release` moves. It uses no Cloudflare credential and applies nothing. It checks that the commit is the one the tag names, builds the site, and prints the offline plan.
3. The owner then plans and applies from a checkout of `release`, with the guarded commands and `--stack reference`.

`vp -C apps/reference run release-check` reads Git only. It passes when:

- the root `package.json` version names a tag `v<version>` that exists here, is annotated (`git cat-file -t` says `tag`) and points at HEAD;
- if the checkout has `origin/release`, HEAD is that commit;
- Git reports no changed, untracked or ignored file that the build or the apply could read: the whole tree is checked for changes and untracked files, and `apps/reference` and `packages` are checked for ignored files too (so a file hidden by `.gitignore`, `.git/info/exclude` or `status.showUntrackedFiles=no` still counts), leaving out `node_modules`, `dist` and `.alchemy`;
- there is no `apps/reference/.env*` file: Alchemy reads `.env` in the folder it starts in, which could turn the domain on while the offline plan says it is off.

## The plan: offline, then live

```fish
vp -C apps/reference run plan
```

This runs the stack's own program against recorders, as the baseline check does, with no account, token, network or state. It shows what the stack declares and changes nothing:

```text
Reference site plan (offline: the stack run against recorders; no account, network or state was used)

stack:  secretcity-dev-kit-reference
stage:  prod (the only stage; pr-<n> and every other stage are refused)
state:  the account's shared Alchemy state store, under this stack's own name

create  Worker "secretcity-dev-kit-reference"  (Website.Vite "Reference")
          build:       apps/reference with vite build; static assets only, no Worker code is uploaded
          assets:      single-page-application fallback to index.html; no Worker runs before the assets
          bindings:    none
          workers.dev: on; version preview URLs off
          domain:      off (detached); set KIT_REFERENCE_DOMAIN to turn it on

Other resources: none. No D1 database, R2 bucket, KV namespace, queue, secret or Access application.
Refused stages checked: pr-1, dev

PLAN DONE: nothing was changed.
```

The live plan and the apply are the kit's guarded commands, with the stack named by `--stack reference` (a fixed list in `tooling/kit/infra-stacks.mjs`: folder `apps/reference`, applied only from `origin/release`):

```fish
vp run infra:plan --stack reference
vp run infra:apply -- <plan code> --stack reference
```

`infra:plan` is read-only and an agent may run it. It prints `infra:plan  stack secretcity-dev-kit-reference  stage prod`, the commit and its label (`origin/release` when the checkout is clean at the release), the state store, one row for the Worker, a `summary` line, `destroys    no`, and `PLAN CODE: <code>` (three groups of four letters and digits, such as `Z98D-S4SE-RE7P`) and the apply line `apply it:   vp run infra:apply -- <plan code> --stack reference`, which is the exact line to run. `infra:apply` is the owner's: it needs a terminal, checks the account, the store and the recorded repository, takes a lock, plans again and refuses a different code, asks for the stage name (`prod`), exports the state, applies, requires an empty re-plan and prints `DONE: applied <code> at <commit>`.

For the reference stack the guarded commands skip every Access check (the team domain, the administrators, the login method): the stack list marks `reference` with `access: false` in `tooling/kit/infra-stacks.mjs`. They still need the account to have a workers.dev name. Each stack also reads the repository record under its own name.

The reference stack never adopts anything. Its stack file exports `stackSettings` with `adoptWorker: undefined`, which is what the guarded plan and apply read (the same export the app's `alchemy.run.ts` has), so for `--stack reference` the adopt guard (`tooling/kit/infra-adopt.mjs`) runs with nothing allowed. A plan row that says `adopted`, or a create or replace row that may adopt when it is applied, is refused with exit 3 by the plan (no `PLAN CODE` is printed) and again by the apply, before any lock or export. The reference plan never prints an `ADOPTS Worker` headline, and never the guard's `note` line about `alchemy.adoptWorker` (that note appears only where the field is set, and the reference stack has no such field). If a plan is refused this way, a Worker named `secretcity-dev-kit-reference` already exists in the account that Alchemy did not make; do not work around it. Tell the owner and look at it in the dashboard.

If a run stops and leaves its lock, the refusal that meets the lock prints the recovery command with the stack flag, to run once you have checked that the holder has stopped: `vp run infra:unlock -- <lock id> --stack reference` (the lock id is 32 lowercase hexadecimal characters). It is the owner's command, like the apply.

## The address: `kit.secretcity.dev`

The custom domain is declared in the stack and **off by default**. It is turned on by one environment value, `KIT_REFERENCE_DOMAIN`, set for the plan and the apply. Alchemy's custom domain makes the DNS record and the certificate itself when the Worker is applied with the domain on. The kit does not choose or write a DNS record, and the owner does not create one by hand: **the owner's DNS step is the apply with `KIT_REFERENCE_DOMAIN=kit.secretcity.dev`.**

The value must be empty, `kit.secretcity.dev`, or one label under it such as `next.kit.secretcity.dev` (lowercase; every other name under `secretcity.dev`, including the apex, `www.` and `board.`, is refused, and so is anything deeper; no scheme, path, port or wildcard). Anything else stops the plan before anything is declared. A fork that publishes its own reference site changes the one pattern in `apps/reference/stack-settings.ts`.

When the value is empty the stack declares `domain: null`, which tells Alchemy to detach every custom domain; leaving the property out would leave a domain that is already attached in place (Alchemy 2.0.0-beta.85). So an apply without the value takes the site off `kit.secretcity.dev`. The detach happens when Alchemy updates the Worker: a domain attached by hand while the state holds none shows no change in the plan, and is not removed. Cloudflare keeps the Advanced Certificate it issued for the hostname after the custom domain is removed; delete it in the dashboard (SSL/TLS, Edge Certificates) if you want it gone.

Alchemy treats the custom domain as a property of the Worker, so a plan that turns it on or off shows the Worker as an **update**, not a new resource.

To see what turning it on would change, with no account:

```fish
env KIT_REFERENCE_DOMAIN=kit.secretcity.dev vp -C apps/reference run plan
```

The `domain:` line then reads `domain:      kit.secretcity.dev (Alchemy makes the DNS record and the certificate)`.

Before the apply with the domain on:

- The zone `secretcity.dev` must be in the same Cloudflare account as the Worker. Alchemy finds the zone from the hostname and does not create one.
- No DNS record named `kit` may exist in the zone. If one does, Cloudflare refuses the custom domain and the apply stops there. Remove or rename the record first, or choose another label.
- The token needs Workers Scripts: Edit (as the state store and the app already need) and permission to read the zone and attach a custom domain to it. Which exact zone permissions Cloudflare asks for has not been confirmed against a live account: read the live plan, which fails before any change if the token lacks one.

## What the owner runs

Three steps, in this order. None is run by an agent. Step 1 changes the repository's settings; steps 2 and 3 change the account.

### Protect the release branch

Do this once, after the first push of `release` (the branch must exist). `secretcity/secretcity-dev-kit` belongs to a user account, and GitHub allows push restrictions by user only on organisation repositories, so the request sends `restrictions: null`: anyone with write access (the owner and any collaborator) can still push, force pushes and deletion are refused, and so every move is a fast-forward. It applies to the owner as well (`enforce_admins`):

```fish
echo '{"required_status_checks":null,"enforce_admins":true,"required_pull_request_reviews":null,"restrictions":null,"required_linear_history":true,"allow_force_pushes":false,"allow_deletions":false}' | gh api -X PUT repos/secretcity/secretcity-dev-kit/branches/release/protection --input -
```

You see a JSON document that starts with the branch's protection URL and contains `"allow_force_pushes":{"enabled":false}`, `"allow_deletions":{"enabled":false}`, `"required_linear_history":{"enabled":true}` and `"enforce_admins":{"url":...,"enabled":true}`, and no `restrictions` key. Without this, "only a fast-forward" is a habit, not a rule. To limit who may push to the owner alone, move the repository to an organisation and add a push restriction there.

### O5: the production apply (site live on its workers.dev address)

From a checkout of the kit:

```fish
git fetch origin --tags; and git switch --detach origin/release; and vp install; and vp -C apps/reference run release-check; and vp -C apps/reference run plan
```

You see `Release v<version> at <40 characters>: clean, and the commit of the tag.`, then the offline plan above ending in `PLAN DONE: nothing was changed.` Then the guarded plan, which is read-only:

```fish
vp run infra:plan --stack reference
```

You see the header, one `create` row for the Worker, `summary     create 1, update 0, replace 0, delete 0, run 0, unchanged 0`, `destroys    no`, and `PLAN CODE: <code>` with the `apply it:` line. Then, at your terminal, with the code:

```fish
vp run infra:apply -- <plan code> --stack reference
```

It asks you to type `prod`, then prints `DONE: applied <plan code> at <commit>`. The site then answers at `https://secretcity-dev-kit-reference.<your workers.dev name>.workers.dev`, and it is public from that moment.

### O6: point `kit.secretcity.dev` at it (DNS and public exposure)

The same plan and apply, with the domain on. First look, with no account:

```fish
env KIT_REFERENCE_DOMAIN=kit.secretcity.dev vp -C apps/reference run plan
```

You see the same plan with `domain:      kit.secretcity.dev (Alchemy makes the DNS record and the certificate)`. Then:

```fish
env KIT_REFERENCE_DOMAIN=kit.secretcity.dev vp run infra:plan --stack reference
```

You see the Worker as an **update** (the custom domain is one of its properties), `summary     create 0, update 1, replace 0, delete 0, run 0, unchanged 0`, `destroys    no`, and a new `PLAN CODE`. Then, at your terminal:

```fish
env KIT_REFERENCE_DOMAIN=kit.secretcity.dev vp run infra:apply -- <plan code> --stack reference
```

You type `prod` and see `DONE: applied <plan code> at <commit>`. After it, `https://kit.secretcity.dev` serves the site and `https://kit.secretcity.dev/version.json` names the release. The plan code covers the plan, so run the plan and the apply with the same value set.

To turn the domain off again, plan and apply without the value: the plan shows the Worker as an update that detaches the domain.

## Releasing a new version

1. Tag the release (the release procedure's tag command; the tag is annotated).
2. Move `release` to the tag: `git push origin 'v2.1.1^{commit}:refs/heads/release'` (a fast-forward when the tag is newer; the protection above refuses anything else).
3. The workflow checks it. Run O5's first command, then the guarded `infra:plan` and `infra:apply`, with `KIT_REFERENCE_DOMAIN=kit.secretcity.dev` set on both so the domain stays on.
