# State

<!-- summary: Where Alchemy records what it made, and its backup -->

Alchemy is the tool that creates the app's supporting resources (the D1 databases, the state-export bucket and the Access application). It remembers what it created in a **state store**, so the next run knows what to change. This page says where that state lives, how it is backed up and how to look at it.

## The state store

Alchemy 2.0 keeps state in a small Worker it deploys into your account, named `alchemy-state-store`, with a Durable Object for storage and two values in Secrets Store: an access token and an encryption key. Values in the store are encrypted with that key. There is one store per account, shared by every Alchemy stack in it.

- **Created once, on purpose.** `vp run deploy` (or `vp run state:bootstrap`) creates it after you type `yes`. `vp run infra:plan` never creates it: on an account without a store it stops and says so. (Alchemy itself would create the store as a side effect of any command, including a plan; the kit's scripts check first so that never happens by surprise.)
- **Cached per machine.** Alchemy caches the store's address and token under `~/.alchemy/`. A second machine, or a CI job, has no cache: the first `vp run deploy` or `vp run infra:plan` there adopts the existing store with the same API token. Nothing needs copying.
- **Why not R2.** Alchemy 2.0.0-beta.85 has a generic bucket-backed store (written for S3 and Cloud Storage) but no R2 backend, so the kit uses Alchemy's Cloudflare store and exports to R2 instead. Checked against the source on 28 Nov 2026.
- **An app's own store.** When the shared store cannot be reached, set `alchemy.stateStore` in `service.yaml`: `workerName` names a store Worker for this app alone and `domain` is a hostname in one of the account's zones to serve it on. `alchemy.run.ts` and the deploy script both read it. This only works when that hostname answers without an Access sign-in: Alchemy (2.0.0-beta.85 to beta.87) checks a new store's `/version` with no Access credentials and gives up after two minutes.
- **State on this machine.** On an account where Access sits in front of every hostname, set `alchemy.stateStore.backend: local`. Alchemy then keeps the state in the ignored `.alchemy/state/` folder at the repository root, and no store Worker is used or created. The state is plain JSON, not encrypted, and exists only on the machine that deploys: do not delete `.alchemy/`, and deploy from one machine. Every deploy still exports it to R2 first, and that export is the copy to restore from on another machine (put the export's records back under `.alchemy/state/<id>/prod/`). `vp exec alchemy state move` moves the stages into a store later.
- **Access.** The store authenticates with its own token. If you ever put an Access application over every Worker in the account, exempt `alchemy-state-store`, or Alchemy loses its state. The kit's own Access application covers only this app's Worker and its Previews.

## Exports to R2

Every `vp run deploy` first writes the stack's whole state, as one JSON document, to the private R2 bucket `<id>-infra-state`, at `state/<id>/prod/<UTC time>.json`. If the export fails, the deploy stops before changing anything. The first deploy has nothing to export; the bucket is created by that deploy.

- Take one by hand with `vp run state:export`.
- The export is the state as the store holds it, decrypted. Treat the bucket as sensitive: keep it private, with no public access and no custom domain. The kit's stack holds no secret values today; never pass a secret to a resource in `alchemy.run.ts` as plain text.
- To read an export: dashboard → R2 → `<id>-infra-state`, or `cf r2 objects get <key> --bucket-name <id>-infra-state`.

## Reading the live state

```sh
vp exec alchemy state read <id>/prod --recursive
```

prints every resource record for this stack as JSON (with the credentials from `.env` in your environment). `vp exec alchemy state read <id>/prod/output` prints only the outputs `vp run deploy` writes to `apps/web/deployment.json`.

## Taking it all down

To remove the app from the account: delete the Worker (dashboard → Workers & Pages), then run `vp exec alchemy destroy --stage prod` with `KIT_WORKER_ID=none` set, which removes the databases, the export bucket and the Access application. Empty the bucket first or the destroy stops. The state store stays for other stacks; `vp exec alchemy state teardown --backend cloudflare` removes it once nothing else uses it. All of these change the account and cannot be undone: export first.
