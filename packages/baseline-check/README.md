# @secretcity/baseline-check

Checks an app against the secretcity baseline ([`docs/baseline.md`](https://github.com/secretcity/secretcity-dev-kit/blob/main/docs/baseline.md)).

```sh
baseline-check <app-dir> [--json] [--repo-root <dir>]
vp run baseline:check          # the kit: checks apps/web; part of `vp run ready`
```

- `<app-dir>` holds the app's `src/` and `worker/`. `service.yaml` and `alchemy.run.ts` are taken from that directory or the nearest parent that has a `service.yaml` (the kit keeps them at the repo root; the monorepo keeps them beside the app). The Worker is declared in `alchemy.run.ts` (`service.yaml` `cloudflare.configPath`).
- `--repo-root` bounds the search for sibling apps (BL-102) and for `packages/app-worker` and `packages/ui`.
- Exit code 1 when any rule reports an `error`; warnings (`warn`) and manual checks do not fail it.
- Each finding has the rule id, severity (`error`, `warn` or `info`), `file:line`, a message and how to fix it. An `info` finding records why a rule did not apply (for example BL-201 for an app without a directory) and the rule passes. `--json` prints the whole report: per-rule outcome, findings, manual checks.

## Rules

BL-407 (TanStack Router) is a heuristic over text: the `@tanstack/react-router` dependency, the router plugin in `vite.config.ts`, a `createRouter` call, and no `location.pathname` or `popstate` use in the app's sources (the router's own `state.location.pathname` is fine). It reports `warn` in 0.5.0 and becomes an `error` in 0.6.0.

Implemented statically: BL-101, 102, 201, 202, 205, 304, 401..407, 501..505, 601..604, 701..710. BL-706 checks that the Access application is declared for production only. BL-103 to BL-105, BL-203, BL-204, BL-206 and BL-301 to BL-303 are retired in 1.0 ([`docs/baseline.md`](https://github.com/secretcity/secretcity-dev-kit/blob/main/docs/baseline.md)). BL-603 (no resource id written into the repository) fails a `deployment.json` and warns about placeholder ids.

Two rules adapt to the repository: BL-403 treats a local frame as an error only once `@secretcity/ui` exports `AppFrame` (a warning before), and BL-601 warns, not fails, when a deployed stack's stage is not `prod`, because renaming a stage is a state migration.

Rules adapt to headless `kind: service` apps: BL-201 applies only to web apps; BL-501 skips a Worker whose main module exports no `fetch` handler (heuristic in `src/rules/worker-fetch-handler.ts`); BL-602 accepts a binding listed in `service.yaml` `alchemy.external`; BL-601 and the `infra:` scripts of BL-504 are not required when the app owns nothing.

The frame rules read one setting, `service.yaml` `frame.dockOrigin` (`src/rules/frame-setting.ts`). BL-304 holds `src/frame-settings.ts` to it (three plain string literals, passed to `AppFrame` as `FRAME_SETTINGS`) and rejects a bundled dock and any other framed origin. BL-505 reads every policy in `_headers` as a browser does (`src/rules/content-policy.ts`: case-insensitive directive names, first directive wins, frames fall back from `frame-src` to `child-src` to `default-src`, `! Content-Security-Policy` detaches) and holds what may be framed to exactly that origin, or to none while it is empty; it also requires `frame-ancestors`. Framing another origin, a wider policy and a missing `frame-ancestors` are errors at every baseline claim; the migration steps are errors for apps that claim 0.8.0 and warnings below. BL-405 reports Kumo's `Badge` and the removed `.tag-chip` in app code, and its rounded-shape warning skips only the design system's own badge components. `src/review-25-probes.test.ts` holds the adversarial probes from the review of the frame.

## Tests

`fixtures/passing-web/` is a conforming web app and `fixtures/passing-service/` a conforming headless service (service tokens, external resources, no directory, no `alchemy.run.ts`). `src/run-baseline-check.test.ts` copies it, breaks one rule group at a time and checks the finding. The real baseline migrations are copied in at test time.

`fixtures/patterns/` holds the "do" and "don't" examples of the reference site's pattern pages (`apps/reference/src/patterns/registry.ts`). Each "don't" must fail the rule its page names, and each "do" must leave a passing app with no error; `apps/reference/src/patterns/pattern-fixtures.test.ts` copies each into a passing app and checks both. The site shows these same files, so the page and the fixture cannot differ.

The sources use erasable TypeScript only, so `bin/baseline-check.mjs` runs them on Node 24 without a build step.

## Reading the Worker

The Worker is declared in the app's Alchemy stack, `alchemy.run.ts`. The checker runs that program in a child Node (Node 22.18 or newer, for type stripping) once for the production stage (`prod`) and once for a Preview stage (`pr-1`), with `alchemy` and `@alchemy.run/cloudflare` replaced by recorders (`src/stack-evaluator`). Nothing is deployed, no account or network is used, and no Alchemy state is read. What each stage declares (the Worker's name, entry, compatibility date, observability, assets, bindings, and every resource the stack constructed) is normalised and checked by the rules, so a rule judges what the stack really produces, not how it is written. The stack's own imports resolve from the app, so install the project first. A stack that throws, or cannot be evaluated, is a BL-701 error with the reason. A resource (a bucket, database, namespace, queue, index, connection, Access application) is recorded when the program constructs it, whether or not it is yielded or bound. A Worker is different, as it is in Alchemy: it is created only when it is yielded or bound, so a Worker that is declared and then dropped is not recorded; one reached only through another Worker's env is judged as an extra Worker with its own bindings, and a Worker that binds itself (directly or through another) is refused. What a Worker's `env` may hold is two things. (a) A stand-in the recorder made: a modelled resource (`D1.Database`, `R2.Bucket`, `KV.Namespace`, `Queues.Queue`, `Vectorize.Index`, `Hyperdrive.Connection`), a ref to a resource another stack owns, a `DurableObject`, or a Worker. (b) Plain data: text, numbers, booleans, null, and arrays and plain objects of these, recorded as text and not judged as a resource. Plain data is read once into a snapshot and refused if it is a Proxy, has a prototype other than `Object.prototype`, `null` or `Array.prototype`, a symbol key, a key that is not enumerable, an accessor, a `Type` or `kind` key at any depth (Alchemy classifies a binding by those), or is nested too deep. The `env` object of every Worker gets the same checks. Anything else is a BL-701 error that names the binding and the stack line. A hand-written `{ type: "d1", ... }` object is plain data: Alchemy classifies by `Type` or `kind`, never by `type`, so it uploads such an object as JSON text and the Worker would get a variable, not the database.

A secret is a `Redacted` value that is a whole binding (`env: { API_KEY: secret }`); the recorder never reads it, and one nested inside other data is refused. The kit's stack builds secrets with `context.secret("NAME")` in `infra/app.ts`, and that is the one place the evaluation treats secrets specially (`packages/app-worker/src/app-secret.mjs`, `resolveAppSecret`). While the checker evaluates (`loadedMode.isEvaluation`: a global the evaluator child's `--import` hook sets; an environment variable alone never counts, and `alchemyInvocation`, `localDevInvocation` and the deploy commands strip or refuse any `BASELINE_CHECK_*` variable) the helper returns a placeholder and never reads the variable, so `vp run ready` passes with the secret unset. A real plan or deploy with the variable unset or empty stops with a message naming it, and nothing is uploaded; under `alchemy dev` an unset value gets a placeholder. `context.secret` refuses `CLOUDFLARE_*`, `ALCHEMY_*` and `BASELINE_CHECK_*` names, so the deploy credential is never bound into the Worker. There is no stand-in `ConfigProvider`: `Config.String("X").pipe(Config.withDefault(""))` and every other config read behave as they do in a real run. BL-708 reads the secret names (`secrets`) as well as `vars`.

Only `D1.Database`, `R2.Bucket`, `KV.Namespace`, `Queues.Queue`, `Vectorize.Index`, `Hyperdrive.Connection`, `Access.*`, `Website.Vite`, `Worker` and `DurableObject` are modelled. Every other member of a modelled namespace, and every other top-level name that `@alchemy.run/cloudflare` exports, is a stand-in that refuses when used, naming `<Family>.<Member>` (`src/stack-evaluator/cloudflare-unmodelled.mjs`, generated; after a version bump run `node packages/baseline-check/src/stack-evaluator/generate-unmodelled.mjs`, which a test insists on).

A resource another stack owns is a ref, `yield* Cloudflare.D1.Database.ref("Catalog", { stack: "pond" })` (also `R2.Bucket.ref`, `KV.Namespace.ref`, `Queues.Queue.ref`), the form Alchemy beta.85 offers. It is accepted only when service.yaml `alchemy.external` lists the binding with that stack as owner (BL-602). A Preview's ref reads its own stage of the other stack, never `prod` (BL-704).

An app that still has `cloudflare.config.ts` or `wrangler.jsonc` fails BL-701. A `wrangler.jsonc` is still read through a legacy fallback so the app's other rules keep reporting; remove it (`readLegacyWranglerConfig` in `src/worker-config.ts`) once no app uses it.

When the evaluation is refused, the BL-205, BL-502 and BL-503 errors that would only follow from it are not printed.

## What the checker is, and is not

The checker is a guardrail against honest mistakes and against shapes it does not model. It is not a security boundary against an author who sets out to fool it: a stack written to deceive it can detect the evaluator (`Cloudflare.recorded`, `BASELINE_CHECK_STACK_FILE`, the global mark `Symbol.for("secretcity.baseline-check.evaluating")`, the module hooks) and behave differently under it. The boundaries that hold are the separate Preview account, where production's D1, Durable Object, R2 and queue ids do not exist; the CI token, which works only in that account; and the Preview guard and the guarded apply.

How a finding is ranked follows from that. A finding that needs deliberately obfuscated app code, and is contained by the account boundary, is a note. These still block: honest code that goes wrong, crossing the account boundary, reaching the state store, a real run seeing `isEvaluation`, and a placeholder upload.
