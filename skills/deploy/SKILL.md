---
name: deploy
description: Prepares and hands over a deploy of the kit's app to the person's own Cloudflare account with `vp run infra:apply <code>`, covering credentials in `.env`, the sign-in lists in `service.yaml`, the read-only plan, what the first deploy does, what to commit afterwards, the state export and the script's STOP lines. Use when asked to deploy, publish, go live, stand up the app on Cloudflare, or fix a deploy that stopped. Not for adding a resource (use add-resource), not for state or secrets design (use manage-state-and-config), not for Previews (use ship-change and verify-preview).
summary: Hand a deploy to the person
---

# Deploy

The person who owns the Cloudflare account runs `vp run infra:apply <code>` at their own terminal, with the code your `vp run infra:plan` printed, and types the stage name. You prepare the ground and show the plan; the script refuses to run without a terminal and has no flag that answers yes, so never look for a way around that. The full walkthrough is [`docs/first-deploy.md`](../../docs/first-deploy.md); where state lives is [`docs/state.md`](../../docs/state.md). The script is `tooling/kit/deploy.mjs`.

## Procedure

1. **Credentials.** The deploy reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the environment, else from the ignored `.env` at the repository root (copy `.env.example`). The person creates the token with the permissions listed in `docs/first-deploy.md` and fills `.env` themselves. Check only that the file exists and is ignored (`git check-ignore .env`). Never print a value, read the token into your context, or put either variable on a command line.
2. **Sign-in lists.** In `service.yaml` under `access`, `adminEmails` holds the people who administer the app, `memberEmails` the people who may use it, and `teamDomain` is the Zero Trust team address (`<team>.cloudflareaccess.com`). The deploy offers to fill an empty `teamDomain` and `adminEmails` from the account, so you may leave them for the person to answer. `loginMethod` empty means sign-in by one-time PIN (the deploy finds the PIN method or offers to turn it on). Set, it is the name of the account's existing login method (Zero Trust, Settings, Authentication, Login methods); the deploy looks it up by that name, allows only it, and never creates or changes a login method. These lists are committed, so in a public repository they are public.
3. **Check the code.** Run `vp run ready`. It must pass before a deploy is handed over.
4. **Show the plan.** Run `vp run infra:plan`. It is read-only and never creates or upgrades the state store; on an account with no current store it stops and says so, which is the normal state before a first deploy. `vp run state:check` says which (missing, current or outdated). Summarise what it would create or change in plain sentences. A plan that fails for any other reason goes to the table below.
5. **Hand over, once.** Put everything in one release card (`ship-change`, step 9): the plan in plain sentences, the Preview, screenshots, and the steps below with every value inline, never "see file X". On an account where `vp run state:check` does not say `current` for the store and `present` for the export bucket, the person first runs `vp run state:bootstrap` themselves (once per account; it asks for a typed `yes` and refuses with `CI` set). Then give them one line to run at their terminal, and what they will see:

   ```sh
   vp run infra:apply <code>
   ```

   It checks the token and the state store (it stops and names `vp run state:bootstrap` if the store or the export bucket is not there; it never creates them), exports the current state to the retained R2 bucket, shows the one plan (the Access application, the database and the Worker) and asks you to type the stage name, applies it, and prints `https://<id>.<subdomain>.workers.dev`, or the hostname in `service.yaml` `cloudflare.domain` when one is set (the same plan adds it to the Access application and attaches it to the Worker). The stack declares the Access application first, from the Worker's hostnames, and the Worker binds its audience, so there is a single pass and no second upload.

6. **After it.** The person commits `service.yaml` if the deploy filled in the address or team domain. Nothing else is written into the repository. Open the address signed out: it must show the Access sign-in page, and `/admin/users` must list the admin.
7. **State export.** Every deploy exports the state first. A person can also run `vp run state:export` at any time; it writes a dated JSON file to the account's retained export bucket (`<state store name>-exports`, default `alchemy-state-store-exports`), which no app stack owns. Treat that bucket as private and sensitive.

## When the script stops

Each failure ends with a line starting `STOP:`. Read it and act on what it says.

| STOP says                                    | What to do                                                                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| names missing credentials                    | The person fills `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in `.env`.                                                                                        |
| Cloudflare refused the token (401/403)       | The token lacks a permission or belongs to another account; compare with the list.                                                                                    |
| needs a person at a terminal to type yes     | Expected when an agent runs it. The person runs it themselves.                                                                                                        |
| state store missing or outdated              | Expected before the first deploy. The person runs `vp run state:bootstrap` and types `yes`.                                                                           |
| no workers.dev subdomain yet                 | The person opens Workers & Pages in the dashboard once and chooses one.                                                                                               |
| `teamDomain` empty and no Zero Trust team    | The person turns on Zero Trust in the dashboard and picks a team name.                                                                                                |
| `loginMethod` not found or ambiguous         | The person puts the login method's exact name in `service.yaml` `access.loginMethod`.                                                                                 |
| WARP sign-in is on (One-time PIN only)       | The person turns WARP authentication identity off, or names a login method instead.                                                                                   |
| `adminEmails` empty                          | Add the person's address to `service.yaml`, or let the deploy ask at a terminal.                                                                                      |
| export bucket missing, or export not written | Nothing was deployed. `vp run state:bootstrap` makes the bucket; check the token's R2 permission.                                                                     |
| state store answers 403 on a plan or deploy  | The store's address is refused. Use the account's shared store or your own store Worker (`docs/state.md`); `backend: local` is refused by the guarded plan and apply. |
| an `alchemy` command failed                  | Read the lines above it, fix that cause, then run `vp run infra:apply <code>` again.                                                                                  |

## Done when

- `vp run ready` passed and the `vp run infra:plan` output (or its expected "no state store" stop) was shown to the person.
- The person has the one deploy line and the note to commit `service.yaml` afterwards if the deploy changed it.
- After they ran it: the address shows the Access sign-in page and `/admin/users` lists the admin.

## Never

- Never run `vp run infra:apply <code>`, `vp run infra:unlock`, `vp run state:bootstrap`, `alchemy deploy` or `alchemy destroy` yourself, and never try to feed it a `yes`.
- Never print, log, commit or pass a token on a command line; never put one in `service.yaml` or `alchemy.run.ts`.
- Never run `alchemy dev` or `alchemy deploy` by hand: `vp run dev` and `vp run infra:apply <code>` build the command line and keep the state store safe.
