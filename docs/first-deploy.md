# First deploy

<!-- summary: Stand the app up on your Cloudflare -->

Stand up the kit's demo app (or an app made from the kit) on your own Cloudflare account in three commands. `vp run state:bootstrap` makes the account's state store and its retained export bucket, once. `vp run infra:plan` shows what production would change and prints a plan code. `vp run infra:apply <code>` is yours alone: it applies exactly that plan, from a clean `origin/main`, after exporting the state. Both of yours ask you to type before they change anything.

## Before you start

| You need                     | Where it comes from                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A Cloudflare account         | Free plan is enough: Workers, D1, R2 and Access (free for up to 50 people).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Zero Trust, with a team name | Dashboard → Zero Trust. The first visit asks for a team name; your sign-in page becomes `https://<team>.cloudflareaccess.com`. The free plan is enough.                                                                                                                                                                                                                                                                                                                                                                                                              |
| A workers.dev subdomain      | Dashboard → Workers & Pages. The first visit asks you to choose one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| An API token                 | Dashboard → My Profile → API Tokens → Create Token → Custom token, with the permissions below, for this account only.                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Vite+ (`vp`)                 | https://viteplus.dev/guide/. `vp install` then fetches Node 24.21.0 and pnpm 12.18.0 for this repository.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| A way to sign in             | Nothing to set up. Keep Zero Trust → Settings → WARP Client → WARP authentication identity off: with it on, someone signed in to the WARP client through another login method would skip the PIN, so the deploy refuses an account that has it on. Turning it on later reopens that path. The app's sign-in is Access's One-time PIN: Access emails a code to a listed address. The deploy turns the One-time PIN login method on if the account lacks it (after you type yes). Other login methods on the account are left as they are and not offered on this app. |
| Or a login method you have   | Optional, in place of the PIN: an existing login method on the account (Zero Trust → Settings → Authentication → Login methods), such as your company's federated identity provider. Put its name in `service.yaml` `access.loginMethod`. The deploy looks it up by that name and allows only it on this app; it never creates or changes a login method. The address the login method sends must match the one you list in `access`.                                                                                                                                |

The token's permissions, all at account level:

| Permission                                                  | Why                                                                                                          |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Workers Scripts: Edit                                       | Upload the Worker (the stack owns it); Alchemy's state store is a Worker too (`state:check` needs only Read) |
| D1: Edit                                                    | Create the database and apply migrations                                                                     |
| Workers R2 Storage: Edit                                    | Create the retained state-export bucket and write exports to it                                              |
| Account Secrets Store: Edit                                 | Alchemy's state store keeps its access token and encryption key there                                        |
| Access: Apps and Policies: Edit                             | Create the Access application in front of the Worker                                                         |
| Access: Organizations, Identity Providers, and Groups: Read | Read your team domain and find the One-time PIN login method (Edit only if the deploy must turn it on)       |
| Account Settings: Read                                      | Resolve the account                                                                                          |

## 1. Give it the credentials

Copy `.env.example` to `.env` (git ignores it) and fill in `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Alchemy reads these two names, so one token covers the whole deploy. If you keep secrets in a secret manager instead, export the two variables in the shell that runs the deploy; the environment wins over `.env`.

Never commit `.env`, never paste the token into a command line, and never put it in `service.yaml` or `alchemy.run.ts`.

## 2. Say who may sign in

In `service.yaml`, under `access`, list your address in `adminEmails` (and anyone else in `adminEmails` or `memberEmails`). You can leave this and `teamDomain` empty: `vp run infra:apply <code>` asks for your address and offers to fill in your team domain from the account. Leave `loginMethod` empty for sign-in by one-time PIN, or set it to the exact name of an existing login method on the account; the deploy does not guess it. The lists are committed with the repository, so in a public repository they are public. [Sign-in and roles](baseline.md#sign-in-and-roles) explains the rules.

## 3. Create the state store and the export bucket (changes the account, once per account)

First look, read-only:

```sh
vp run state:check
```

On a new account you see `state-store: missing` and `export-bucket: missing`, and the command exits with code 10 ([state](state.md#check-and-bootstrap) lists the codes). Then create both. This is a person's step: it refuses to run with `CI` set or without a terminal, shows what it will create and waits for you to type `yes`.

```sh
vp run state:bootstrap
```

You see the two things it will create (Alchemy's state store, a small Worker with a Durable Object and two Secrets Store values; and the private R2 bucket `alchemy-state-store-exports`, which no app stack owns), then the question. After `yes` it creates them and ends with `DONE`. Run it again at any time: with both in place it says so and changes nothing. A later kit release that needs a newer store shows `outdated` in `state:check`; the same command upgrades it.

**Done when** `vp run state:check` prints `state-store: current` and `export-bucket: present` and exits 0.

## 4. Plan, then apply (changes the account)

Production is two steps, and the second is yours alone. Before them, `service.yaml` must be committed on `main` with `cloudflare.accountId` (your account's 32-character id; it identifies the account and is not a secret) and, under `access`, `teamDomain` and `adminEmails`. The commands read these and never fill them in. They stop and say what is empty.

The first step is read-only, and an agent may run it for you:

```sh
vp run infra:plan
```

It prints what the stack would create or change, ends with a 12-character plan code such as `ABCD-1234-EFGH`, and writes nothing. It runs from a fresh clone of your repository's `main` (the one `state:bootstrap` recorded), not from your checkout, so it describes `main` whatever your checkout holds; a note says when your checkout differs. It prints no code when it cannot stand behind the plan (another account, a missing login method), and says why. The code is a hash of the plan, the commit, the stage, the account, the stack and its folder, the state store and the tool versions.

The second step changes the account. Run it yourself, at your terminal, with the code you read the plan under:

```sh
vp run infra:apply ABCD-1234-EFGH
```

In order, it:

1. Refuses when `CI` or `ALCHEMY_DEV` is set, when standard input or output is not a terminal, or when an agent started it.
2. Checks the account, the token's reach and the tool versions, then that the state store is current and the export bucket is present and private. It never creates or upgrades either.
3. Reads which repository `state:bootstrap` recorded in the retained bucket (not a file of the branch), and makes a fresh clone of it at the fetched tip of `main` in a temporary folder (deleted afterwards), over https through `gh auth login` for a github.com repository or over ssh through your own `~/.ssh`; your checkout's state is not used and it need not be clean; its guard half, `vp` and `node_modules` are trusted. It installs from the frozen lockfile in the clone without running install scripts, then runs the rest from the clone.
4. Takes a lock in the retained bucket, then plans again and refuses, printing the fresh code, if it differs from yours.
5. Refuses a plan that deletes anything unless you add `--allow-destroy`; the plan lists exactly what goes.
6. Asks you to type the stage name (`prod`), exports the state to the retained bucket and checks the export, applies the same plan, then plans once more and requires it to be empty.
7. Releases the lock and prints `DONE`.

If it stops after the export, it says `INCOMPLETE`, names the export and what to run next (`vp run infra:drift`, then `vp run infra:plan`). `vp run infra:drift` is a read-only check that exits 4 when the account no longer matches the state. A lock left behind by a run that died is never taken over for you: the refusal names `vp run infra:unlock -- <lock id>`, which is yours to run once you have checked that nothing is applying.

The typed confirmations are a speed bump, not a lock against a hostile program: they stop a slip, and they are read at the terminal of the process you started. If the plan creates, updates or replaces a database and a migration in the stack's `migrations/` folder drops or empties something (a `DROP`, a `DELETE` or `UPDATE` without `WHERE`, a `REPLACE`), the apply lists those statements and asks for a separate typed `yes` before it asks for the stage name. Read them; the check cannot tell that `WHERE 1` selects every row.

To also see the account's hostnames in the plan, set `cloudflare.domain` as described below.

The reference site (`apps/reference`) is a second stack with its own plan and apply. Name it with `--stack reference` on all three commands. It is applied only from a checkout of `origin/release`, never `main`.

**Done when** the address opens the Access sign-in page, you sign in with your address, and `/admin/users` lists you as `admin`. The address is `https://<id>.<subdomain>.workers.dev`, or the app's own hostname when `service.yaml` `cloudflare.domain` sets one.

## 5. Check it

1. Open the address in a private window. You see the Access sign-in page, not the app.
2. Access asks for your address and emails you a code (or, with `access.loginMethod` set, sends you to that login method); use an address in `adminEmails`. The app loads, and `/admin/users` lists you as `admin`.
3. An address that is not listed is stopped by Access. If Access lets someone through whom the app does not list (for example after you edit the lists but before you apply again), the app says "Not on the list".
4. Open `/api/health` while signed out. It still asks for sign-in, because Access sits in front of the whole Worker.

## The app's own hostname

Set `cloudflare.domain` in `service.yaml` to a hostname in one of the account's zones, such as `app.example.com`, and run `vp run infra:plan`, then `vp run infra:apply <code>`. The plan adds the hostname to the Access application; after your `yes`, the same apply attaches it to the Worker as a custom domain. Access covers the hostname before it is live. The workers.dev address stays on behind the same Access application, and Previews use it. The token also needs Zone: Read and Workers Routes: Edit on that zone.

## Later deploys

Change the stack through a pull request, merge it, then run `vp run infra:plan` and `vp run infra:apply <code>` from a fresh `main`. The Worker is part of the same plan, so there is no second step. Each apply exports the state first. A list change reaches both Access and the app in the same run.

## Previews

A Preview is the stack's `pr-<n>` stage, a second copy of the app with its own database and its own Worker name (`<id>-pr-<n>`). `infra:apply` never creates one: it applies production only. A Preview declares no Access application, so whoever deploys it supplies `PREVIEW_ACCESS_AUD` and `PREVIEW_ACCESS_TEAM_DOMAIN` (the audience and team domain of an Access application that covers the Preview's address); while they are empty the Worker refuses every request. [Delivery](delivery.md) has the whole pathway, including verifying a Preview.

## Secrets, if the app has any

The kit itself needs none. When a feature needs an API key, keep the value out of the repository: bind it in `infra/app.ts` with `context.secret`, return it in `env`, and export the value in the shell that runs `vp run infra:plan` and, for a person, `vp run infra:apply <code>`. The name then appears in the Worker's `Env` type with no generated file:

```ts
export default function appInfra(context: AppInfraContext) {
  return Effect.gen(function* () {
    const apiKey = yield* context.secret("APP_API_KEY");
    return { env: { API_KEY: apiKey } };
  });
}
```

`vp run ready` passes without the value, because `baseline-check` never reads it. A real plan or deploy with the variable unset stops with a message naming it and uploads nothing, so an empty secret never reaches the Worker. For local development put it in `apps/web/.dev.vars` (ignored by git); `vp run dev` binds a placeholder when the variable is unset.

## Protect `main`

Require pull requests and the CI checks (`verify` and `secrets` in `.github/workflows/ci.yml`) before merging to `main`, and block force pushes.
