# The reference site

The reference site (`apps/reference`) is the kit's public showcase: every pattern the kit draws, with sample data, plus `/llms.txt`, `/patterns.json` and `/version.json`. It is a static single-page app. It has no sign-in, no database, no secret and no call to any API, so it is safe to be public. It lives in the kit repository and is never copied into an app made from it.

This page says how the site is built, how a release reaches it, how it gets its address `kit.secretcity.dev`, and what the owner runs.

## What gets deployed

One Cloudflare Worker that serves static assets and runs no code of its own. Its Alchemy stack is `apps/reference/alchemy.run.ts`, separate from the app stack in the repository root:

|            | The app stack (`alchemy.run.ts`)                               | The reference stack (`apps/reference/alchemy.run.ts`)                                     |
| ---------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Stack name | `service.yaml` `id`                                            | `secretcity-dev-kit-reference`, fixed in `apps/reference/stack-settings.ts`               |
| Stages     | `prod`, and `pr-<n>` for Previews                              | `prod` only. Any other stage is refused, so a pull request never deploys it               |
| Worker     | `service.yaml` `id`                                            | `secretcity-dev-kit-reference`                                                            |
| Sign-in    | Cloudflare Access in production                                | None. The site is public                                                                  |
| Resources  | Worker, D1 database, Access application                        | The Worker. No database, bucket, KV, queue, secret or Access application, and no bindings |
| State      | The account's shared Alchemy store, under the app's stack name | The same store, under the reference stack's own name                                      |

The two stacks share nothing but the state store, and each keeps its own state path (`<stack name>/prod`). The reference stack never adopts a resource, and the kit's tests (`tooling/kit/reference-stack.test.mjs`) fail if its source gains Access, a D1 database, an R2 bucket, a KV namespace, a queue, a secret, a binding or another stage, or if anything in `apps/reference` reads the Access identity or calls the app's API.

The site's headers are in `apps/reference/public/_headers`: scripts from the same origin only, no framing, no other origin. They have not been checked in a browser on a live address; do that on the first apply.

## Built from the release branch

Workers Builds is not used. The site is built and uploaded by Alchemy, from the machine of the person who applies it, and it is always built from the `release` branch:

1. A release is a tag (`v2.0.0`). After the tag exists, the owner moves the `release` branch to the same commit. Nothing else writes to it, and nothing builds the site from `main`.
2. `.github/workflows/reference-release.yml` runs when `release` moves. It uses no Cloudflare credential and applies nothing. It checks that the commit is the one the tag names (`vp run reference:release-check`), builds the site, and prints the offline plan (`vp run reference:plan`).
3. The owner then plans and applies from a checkout of `release`.

`vp run reference:release-check` reads Git only. It passes when the checkout is clean, HEAD is the commit of the tag the root `package.json` version names (`v<version>`), and, if the checkout has `origin/release`, HEAD is that commit too.

## The plan, offline and live

```sh
vp run reference:plan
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
          domain:      off (set KIT_REFERENCE_DOMAIN to turn it on)

Other resources: none. No D1 database, R2 bucket, KV namespace, queue, secret or Access application.
Refused stages checked: pr-1, dev

PLAN DONE: nothing was changed.
```

The live plan and the apply are the kit's guarded commands, `infra:plan` and `infra:apply`, pointed at the reference stack's folder, `apps/reference`, and at the `release` branch instead of `main`. This page does not reimplement them.

**Seam, until the guarded apply is merged.** The guarded apply is a separate change that is not in this one. Two things are left for the point where both are merged, and nothing else in the reference stack depends on them:

- The guarded commands must take the stack's folder (`apps/reference`) and run Alchemy there. `alchemy.run.ts` is found in the folder Alchemy starts in, so the kit's command builder (`alchemyInvocation`, `tooling/kit/state-store.mjs`) starts it with that folder as its working directory. The reference stack's constants are in `apps/reference/stack-settings.ts`: the stack name, the one stage, the branch name `release` and the environment variable below.
- Their "clean checkout of `origin/main`" check must name `origin/release` for this stack (`REFERENCE_RELEASE_BRANCH`).

Until then, nothing applies the reference stack: no script in this repository does, and a test holds that.

## The address: `kit.secretcity.dev`

The custom domain is declared in the stack and **off by default**. It is turned on by one environment value, `KIT_REFERENCE_DOMAIN`, set for the apply. Alchemy's custom domain makes the DNS record and the certificate itself when the Worker is applied with the domain on. The kit does not choose or write a DNS record, and the owner does not create one by hand: **the owner's DNS step is the apply with `KIT_REFERENCE_DOMAIN=kit.secretcity.dev`.**

The value must be empty or one lowercase hostname (no scheme, path, port or wildcard); anything else stops the plan before anything is declared. To see what turning it on would change, with no account:

```sh
env KIT_REFERENCE_DOMAIN=kit.secretcity.dev vp run reference:plan
```

The `domain:` line then reads `domain:      kit.secretcity.dev (Alchemy makes the DNS record and the certificate)`.

Before the apply with the domain on:

- The zone `secretcity.dev` must be in the same Cloudflare account as the Worker. Alchemy finds the zone from the hostname and does not create one.
- No DNS record named `kit` may exist in the zone. If one does, Cloudflare refuses the custom domain and the apply stops there without touching the Worker. Remove or rename the record first, or choose another hostname.
- The token needs Workers Scripts: Edit (as the state store and the app already need) and permission to read the zone and attach a Worker route or custom domain to it. Which exact zone permissions Cloudflare asks for has not been confirmed against a live account: read the live plan, which fails before any change if the token lacks one.

## What the owner runs

Two steps, in this order. Neither is run by an agent.

**O5: the production apply (site live on its workers.dev address).** From a checkout of the kit at `release`:

```fish
git fetch origin --tags; and git switch --detach origin/release; and vp install; and vp run reference:release-check; and vp run reference:plan
```

You see `Release v<version> at <40 characters>: clean, and the commit of the tag.`, then the plan above ending in `PLAN DONE: nothing was changed.` Then the guarded plan and apply for the reference stack: `infra:plan`, which prints a plan code, and `infra:apply <code>`. After the apply, the site answers at `https://secretcity-dev-kit-reference.<your workers.dev name>.workers.dev`. It is public from this moment, on that address.

**O6: point `kit.secretcity.dev` at it (DNS and public exposure).** The same guarded plan and apply, with the domain on:

```fish
env KIT_REFERENCE_DOMAIN=kit.secretcity.dev vp run reference:plan
```

You see the same plan with `domain:      kit.secretcity.dev (Alchemy makes the DNS record and the certificate)`. Then run the guarded `infra:plan` and `infra:apply <code>` with `KIT_REFERENCE_DOMAIN=kit.secretcity.dev` set. The plan lists the custom domain as a new resource and the Worker unchanged; after the apply, `https://kit.secretcity.dev` serves the site and `https://kit.secretcity.dev/version.json` names the release.

To turn the domain off again, run the apply without the value; Alchemy removes the custom domain and its record, and the workers.dev address stays.

## Releasing a new version

1. Tag the release (the release procedure's tag command).
2. Move `release` to the tag: `git push origin 'v2.0.0^{commit}:refs/heads/release'` (a fast-forward when the tag is newer). The branch is only ever moved forward to a tag.
3. The workflow checks it. Run O5's first command, then the guarded `infra:plan` and `infra:apply <code>`, with `KIT_REFERENCE_DOMAIN=kit.secretcity.dev` set so the domain stays on.
