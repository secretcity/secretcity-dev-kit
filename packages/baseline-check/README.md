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

The sources use erasable TypeScript only, so `bin/baseline-check.mjs` runs them on Node 24 without a build step.

## Reading the Worker

The Worker is declared in the app's Alchemy stack, `alchemy.run.ts`. The checker runs that program in a child Node (Node 22.18 or newer, for type stripping) once for the production stage (`prod`) and once for a Preview stage (`pr-1`), with `alchemy` and `@alchemy.run/cloudflare` replaced by recorders (`src/stack-evaluator`). Nothing is deployed, no account or network is used, and no Alchemy state is read. What each stage declares (the Worker's name, entry, compatibility date, observability, assets, bindings, and every resource the stack constructed) is normalised and checked by the rules, so a rule judges what the stack really produces, not how it is written. The stack's own imports resolve from the app, so install the project first. A stack that throws, or cannot be evaluated, is a BL-701 error with the reason. A resource (a bucket, database, namespace, queue, index, connection, Access application) is recorded when the program constructs it, whether or not it is yielded or bound. A Worker is different, as it is in Alchemy: it is created only when it is yielded or bound, so a Worker that is declared and then dropped is not recorded; one reached only through another Worker's env is judged as an extra Worker with its own bindings, and a Worker that binds itself (directly or through another) is refused. A hand-written env value is accepted only as `{ type: "d1" | "r2" | "kv" | "queue" | "durable-object" | "durable-object-class", ... }` carrying only that type's known keys (`name`, `id`, `worker`, `exportName`); anything else, including an Alchemy `Type` or `kind` marker or a lookalike `type`, is refused naming the binding. Every other top-level name that `@alchemy.run/cloudflare` exports and the recorder does not model is a stand-in that refuses when used (`src/stack-evaluator/cloudflare-unmodelled.mjs`, generated; after a version bump run `node packages/baseline-check/src/stack-evaluator/generate-unmodelled.mjs`, which a test insists on). A bound object or resource kind the checker cannot classify is a BL-701 error that names it; the BL-502 and BL-503 errors that would only follow from a refused evaluation are not printed.

An app that still has `cloudflare.config.ts` or `wrangler.jsonc` fails BL-701. A `wrangler.jsonc` is still read through a legacy fallback so the app's other rules keep reporting; remove it (`readLegacyWranglerConfig` in `src/worker-config.ts`) once no app uses it.

A binding written by hand for a resource another stack owns (`{ type: "d1" | "r2" | "kv" | "queue", ... }` in the Worker's env) is accepted only when service.yaml `alchemy.external` lists it (BL-602).
