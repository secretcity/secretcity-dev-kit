# @secretcity/create-app

A [Vite+ generator](https://viteplus.dev/guide/create) (`vp create`, a [Bingo](https://www.create.bingo) template) that writes a baseline app into `apps/<name>` of a monorepo that vendors the baseline packages. It is the monorepo door of [decision 0002](https://github.com/secretcity/secretcity-dev-kit/blob/main/decisions/0002-routing-bootstrap-and-upgrades.md); a standalone app starts with `copier copy` instead.

## Use

Register it once in the monorepo's root `vite.config.ts`, then run it:

```ts
export default defineConfig({
  create: {
    templates: [
      { name: "app", description: "A secretcity baseline app", template: "./packages/create-app" },
    ],
  },
});
```

```bash
vp create app -- --name chores --tile c --description "Shared chores."
# a headless Worker instead of a web app:
vp create app -- --name ingest-gate --kind service --tile i --description "Takes events in."
# or directly:
node packages/create-app/bin/index.ts --name chores --tile c --description "Shared chores."
```

| Option          | Meaning                                                                          |
| --------------- | -------------------------------------------------------------------------------- |
| `--name`        | App folder and stack id: `apps/<name>`, `@secretcity/<name>`, the Worker name    |
| `--tile`        | One lowercase letter, different from your other apps                             |
| `--description` | One line on what the app does                                                    |
| `--kind`        | `web` (default) or `service`                                                     |
| `--app`         | App id; defaults to `--name`                                                     |
| `--title`       | Display name; defaults to the capitalised name                                   |
| `--repository`  | GitHub `owner/repo` of the monorepo; defaults to `secretcity/secretcity-dev-kit` |
| `--directory`   | Where to write; defaults to `apps/<name>` under the monorepo root                |

It prints the follow-ups (the `infra/builds/workers.json` entry, the tile, the sign-in settings and the Access application). `vp create` runs a generator from the parent folder of the generator's package and only integrates what is written beneath it, so it does not run `vp install` for you: run `vp install` and `vp run ready` next.

## What it writes

A **web** app is the kit's template app with a new identity: `package.json` (`workspace:*` and `catalog:` only, with the scripts a monorepo app needs), `service.yaml` (schema 3, the kit's `baseline.version`, `cloudflare.configPath: alchemy.run.ts`, `deploymentOwner: alchemy`), `alchemy.run.ts` (the Alchemy stack that declares the Worker, its D1 database and, in production, the Access application; it reads its identity from `service.yaml`), `infra/app.ts` (empty: your own resources and bindings), `dev.mjs` (what `vp run dev` runs: `alchemy dev` with local state and no Cloudflare account), `vite.config.ts` with the TanStack Router plugin, `src/routes` and the `AppFrame` root layout, the Worker, the baseline migrations, `public/` (CSP `_headers`, fonts, the kit's tile), `AGENTS.md` and a `.gitignore` for local state.

A **service** is a headless Worker: an `alchemy.run.ts` that declares it with `Cloudflare.Worker`, an Access-authenticated `worker/entry.ts` that accepts service tokens, `dev.mjs`, `service.yaml` (`kind: service`) and `AGENTS.md`. It binds no resource of its own; add them to the stack when it needs one. The Worker's `Env` type is inferred from the stack, so a generated app has no `cloudflare.config.ts`, no `deployment.json`, no type generation step and no `cf` dependency.

Run `vp run ready` in the monorepo. A new web app warns about incomplete sign-in settings (BL-205, BL-502). A service needs its own Access application. It returns 401 until `access.teamDomain` in `service.yaml` and `ACCESS_AUD` in `alchemy.run.ts` are set.

## One source, no drift

`template/app` is a byte copy of `apps/web` (plus the kit's `alchemy.run.ts`, `infra/app.ts`, `service.yaml` and `migrations/`), written by `vp run create-app:sync-template` and checked by `vp run create-app:check-template` in `ready`. The generator rewrites only identity (names, ids, the brand module, the page title) and the lines that differ between the kit repository and a monorepo: the stack file is one folder up from the Worker, not three, and the kit's `tooling/` folder is not there, so the app gets its own `dev.mjs`. Its tests generate with the kit's own identity and require every file of `apps/web` back, unchanged except for a short, documented list. `template/service` holds the service Worker sources by hand.

The integration test generates a web app and a service into a throwaway monorepo that vendors the baseline packages. It type-checks, tests and runs `baseline-check` on both and builds the web app. The service tests exercise the request handler locally. The stack check uses Alchemy recorders and requires no Cloudflare account.
