---
name: add-resource
description: Adds a D1 table, R2 bucket, KV namespace or Queue to an app by declaring it in infra/app.ts, the app's extension point in the Alchemy stack, and writing the migration. Use when a feature needs storage or a queue. Not for deploying it (use deploy; a person runs that), not for Access applications (use new-app or new-service).
---

# Add a resource

One Alchemy stack owns the whole app: the kit's part is `alchemy.run.ts` (the Worker, its D1 database, the Access application), and yours is `infra/app.ts` ([`docs/architecture.md`](../../docs/architecture.md)). A resource declared in `infra/app.ts` and returned in `env` is created by the same plan and appears in the Worker's `Env` under the same name, so there is no binding file and no generated type. Rules: BL-201, BL-202, BL-601 to BL-603. This skill produces code and a plan; the person who runs `vp run infra:apply <code>` applies it.

## Procedure

1. Open `infra/app.ts`. It is yours: a kit release never overwrites it, and `alchemy.run.ts` stays untouched. Declare the resource inside the function and return it in `env`:

   ```ts
   export default function appInfra(context: AppInfraContext) {
     return Effect.gen(function* () {
       const uploads = yield* Cloudflare.R2.Bucket("Uploads", { name: context.name("uploads") });
       return { env: { UPLOADS: uploads } };
     });
   }
   ```

   Use `Cloudflare.R2.Bucket`, `Cloudflare.KV.Namespace` (takes `title`), `Cloudflare.Queues.Queue` or `Cloudflare.D1.Database` (takes `migrations: "./migrations"`). Where a resource takes a physical name, build it with `context.name("<base>")`: it adds the stage outside production, so a Preview never shares a resource with production (BL-704).

2. Do not reuse a binding name the kit already uses (they are listed in `infra/app.ts`); the stack refuses a duplicate. Add a secret the same way, with `context.secret("NAME")`, which reads the value from the environment of whoever deploys it and refuses a real run when it is unset; never as plain text.
3. Use the typed binding in the Worker as `env.UPLOADS`. Add the field to `AppWorkerEnvironment` in `apps/web/worker/types.ts` only if a test needs to build the environment without the rest.
4. For D1 schema, add `migrations/<number>_<what_it_does>.sql`:
   - App migrations count up from the app's own last number and stay below 9000.
   - `0001` to `0004` and `9003` onward are the baseline's: byte-identical copies, never edited (`vp run baseline:sync-migrations` restores them).
   - Applied files are never renamed or edited; a change is a new file. No two files share a number.
   - Every table carries the deployment key and every query filters by it, so previews do not see production rows.
5. Test the code that uses the resource against the in-memory SQLite helper (`packages/app-worker/src/sqlite-d1-test-database.ts`) for D1, or a fake binding for the others. `vp run dev` runs `alchemy dev`, which applies `migrations/` to the local database and emulates the other resources, so you can use it in the running app with no account.
6. Run `vp run infra:plan` and keep its output. It must list exactly the resources you added. Run `vp run ready`.
7. Hand the person: the plan output, then `vp run infra:apply <code>` (it exports the state, then Alchemy creates the resource and applies migrations; see the `deploy` skill). Nothing is pasted back into the repository. Deliver the branch with `ship-change`.

## Done when

- `vp run ready` passes with `baseline-check` 0 errors (BL-201, BL-202, BL-602 for the new resource).
- `vp run infra:plan` lists only the intended resources.
- The resource is declared in `infra/app.ts` and returned in `env`, and the handover has the exact commands.

## Never

- Never run `vp run infra:apply <code>`, `infra:apply` or an R2 upload.
- Never rename or rewrite an applied migration, or change an existing resource's name, binding or stack id; that is a planned migration.
- Never create a resource in the dashboard or with `cf` without declaring it in the stack.
- Never edit `alchemy.run.ts` to add an app resource, and never put an id from another account or a secret in the repository.
