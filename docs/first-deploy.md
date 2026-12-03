# First deploy

Stand up the kit's demo app (or an app made from the kit) on your own Cloudflare account in two commands. `vp run state:bootstrap` makes the account's state store and its retained export bucket, once. `vp run deploy` creates the databases and the Access application, uploads the Worker, and prints the address. Both show what they will change and do nothing until you type `yes`.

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

| Permission                                                  | Why                                                                                                    |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Workers Scripts: Edit                                       | Upload the Worker; Alchemy's state store is a Worker too (`state:check` needs only Read)               |
| D1: Edit                                                    | Create the two databases and apply migrations                                                          |
| Workers R2 Storage: Edit                                    | Create the retained state-export bucket and write exports to it                                        |
| Account Secrets Store: Edit                                 | Alchemy's state store keeps its access token and encryption key there                                  |
| Access: Apps and Policies: Edit                             | Create the Access application in front of the Worker                                                   |
| Access: Organizations, Identity Providers, and Groups: Read | Read your team domain and find the One-time PIN login method (Edit only if the deploy must turn it on) |
| Account Settings: Read                                      | Resolve the account                                                                                    |

## 1. Give it the credentials

Copy `.env.example` to `.env` (git ignores it) and fill in `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Alchemy and `cf` both read these two names, so one token covers the whole deploy. If you keep secrets in a secret manager instead, export the two variables in the shell that runs the deploy; the environment wins over `.env`.

Never commit `.env`, never paste the token into a command line, and never put it in `service.yaml` or `cloudflare.config.ts`.

## 2. Say who may sign in

In `service.yaml`, under `access`, list your address in `adminEmails` (and anyone else in `adminEmails` or `memberEmails`). You can leave this and `teamDomain` empty: `vp run deploy` asks for your address and offers to fill in your team domain from the account. Leave `loginMethod` empty for sign-in by one-time PIN, or set it to the exact name of an existing login method on the account; the deploy does not guess it. The lists are committed with the repository, so in a public repository they are public. [Sign-in and roles](baseline.md#sign-in-and-roles) explains the rules.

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

## 4. Deploy (changes the account)

```sh
vp run deploy
```

What happens, in order:

1. It checks the token and reads the account: the state store, this app's Worker and the workers.dev subdomain. If the store is not current, or the export bucket is missing, it stops and names `vp run state:bootstrap`; it never creates or upgrades them.
2. It fills in `service.yaml` `access` if it is empty, after asking.
3. It finds the login method: with `service.yaml` `access.loginMethod` empty, the account's One-time PIN method, or it offers to turn it on (and refuses an account that lets the WARP client stand in for the PIN); with a name set, the existing method of that name, and it stops if there is none (a WARP sign-in is then only noted). The Access application allows only that method.
4. It exports the current state to the retained R2 bucket (nothing to export on the first run).
5. It shows the Alchemy plan and asks you to type `yes`. Then it applies it and writes the database ids and the Access audience to `apps/web/deployment.json`.
6. It uploads the Worker with `cf deploy`.
7. On the first deploy only, it shows a second plan, for the Access application (Access can only point at a Worker that exists), asks again, applies it and uploads the Worker once more with the audience.
8. It prints the address: `https://<id>.<subdomain>.workers.dev`, or the app's own hostname when `service.yaml` `cloudflare.domain` sets one.

It never runs unattended. There is no flag that answers yes for you, and without a terminal it stops before any change. To see what a deploy would change without changing anything, run `vp run infra:plan`.

Then commit `service.yaml` and `apps/web/deployment.json`. Neither holds a secret; committing them lets the next deploy, and any CI build, bind the same resources.

**Done when** the address opens the Access sign-in page, you sign in with your address, and `/admin/users` lists you as `admin`.

## 5. Check it

1. Open the address in a private window. You see the Access sign-in page, not the app.
2. Access asks for your address and emails you a code (or, with `access.loginMethod` set, sends you to that login method); use an address in `adminEmails`. The app loads, and `/admin/users` lists you as `admin`.
3. An address that is not listed is stopped by Access. If Access lets someone through whom the app does not list (for example after you edit the lists but before you deploy again), the app says "Not on the list".
4. Open `/api/health` while signed out. It still asks for sign-in, because Access sits in front of the whole Worker.

## The app's own hostname

Set `cloudflare.domain` in `service.yaml` to a hostname in one of the account's zones, such as `app.example.com`, and run `vp run deploy`. The plan adds the hostname to the Access application; after your `yes`, the upload attaches it to the Worker as a custom domain. Access covers the hostname before it is live. The workers.dev address stays on behind the same Access application, and Previews use it. The token also needs Zone: Read and Workers Routes: Edit on that zone.

## Later deploys

Run `vp run deploy` again after changing resources, the sign-in lists or the Worker. Each run exports the state first, shows the plan and waits for `yes`. A list change reaches both Access and the app in the same run.

## Optional: Workers Builds and Previews

The single command is the supported path in 1.0. If you also want every push to `main` to deploy and every branch to get a Preview, connect the repository in the dashboard (Workers & Pages → Create → Import a repository) with these settings. The Worker name must match `worker.name` in `cloudflare.config.ts`.

| Setting                            | Value                                                             |
| ---------------------------------- | ----------------------------------------------------------------- |
| Production branch                  | `main`                                                            |
| Root directory                     | `/`                                                               |
| Build command                      | `cd apps/web && pnpm exec cf build`                               |
| Deploy command                     | `cd apps/web && pnpm exec cf deploy --prebuilt --mode production` |
| Preview deploy command             | `cd apps/web && pnpm exec cf previews deploy`                     |
| Builds for non-production branches | On                                                                |

The builds read `deployment.json` and `service.yaml` from the repository, so commit them after each `vp run deploy`. Workers Builds only uploads the Worker; resources and the Access application still change only through `vp run deploy`. Previews use the Preview database and sit behind the same Access application. [Delivery](delivery.md) has the whole pathway, including verifying a Preview.

## Secrets, if the app has any

The kit itself needs none. When a feature needs an API key, keep the value out of the repository: push it to the Worker with `cf workers secrets bulk --worker <worker name> --secrets @<file>`, from a file you delete straight after, declare the name in `apps/web/worker/types.ts`, add `<NAME>: bindings.secret()` to `cloudflare.config.ts`, and run `vp run cf:types`. For local development put it in `apps/web/.dev.vars` (ignored by git).

## Protect `main`

Require pull requests and the CI checks (`verify` and `secrets` in `.github/workflows/ci.yml`) before merging to `main`, and block force pushes.
