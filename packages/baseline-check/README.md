# @secretcity/baseline-check

Checks an app against the secretcity baseline ([`docs/baseline.md`](https://github.com/secretcity/secretcity-dev-kit/blob/main/docs/baseline.md)).

```sh
baseline-check <app-dir> [--json] [--repo-root <dir>]
vp run baseline:check          # the kit: checks apps/web; part of `vp run ready`
```

- `<app-dir>` holds the app's `src/` and `worker/`. `service.yaml` and `alchemy.run.ts` are taken from that directory or the nearest parent that has a `service.yaml` (the kit keeps them at the repo root; the monorepo keeps them beside the app). The Worker configuration is `cloudflare.config.ts` at `service.yaml` `cloudflare.configPath`.
- `--repo-root` bounds the search for sibling apps (BL-102) and for `packages/app-worker` and `packages/ui`.
- Exit code 1 when any rule reports an `error`; warnings (`warn`) and manual checks do not fail it.
- Each finding has the rule id, severity (`error`, `warn` or `info`), `file:line`, a message and how to fix it. An `info` finding records why a rule did not apply (for example BL-201 for an app without a directory) and the rule passes. `--json` prints the whole report: per-rule outcome, findings, manual checks.

## Rules

BL-407 (TanStack Router) is a heuristic over text: the `@tanstack/react-router` dependency, the router plugin in `vite.config.ts`, a `createRouter` call, and no `location.pathname` or `popstate` use in the app's sources (the router's own `state.location.pathname` is fine). It reports `warn` in 0.5.0 and becomes an `error` in 0.6.0.

Implemented statically: BL-101, 102, 201, 202, 205, 304, 401..407, 501..505, 601..604, 701..705 and 707. BL-706 checks a declared triggers file (`infra/builds/workers.json`) when the repository has one and is `manual` otherwise, with guidance. BL-103 to BL-105, BL-203, BL-204, BL-206 and BL-301 to BL-303 are retired in 1.0 ([`docs/baseline.md`](https://github.com/secretcity/secretcity-dev-kit/blob/main/docs/baseline.md)). BL-603 (ids match what the stack outputs) is confirmed by `vp run infra:plan`; statically it warns about placeholder ids.

Two rules adapt to the repository: BL-403 treats a local frame as an error only once `@secretcity/ui` exports `AppFrame` (a warning before), and BL-601 warns, not fails, when a deployed stack's stage is not `prod`, because renaming a stage is a state migration.

Rules adapt to headless `kind: service` apps: BL-201 applies only to web apps; BL-501 skips a Worker whose main module exports no `fetch` handler (heuristic in `src/rules/worker-fetch-handler.ts`); BL-602 accepts a binding listed in `service.yaml` `alchemy.external`; BL-601 and the `infra:` scripts of BL-504 are not required when the app owns nothing.

The frame rules read one setting, `service.yaml` `frame.dockOrigin` (`src/rules/frame-setting.ts`). BL-304 holds `src/frame-settings.ts` to it (three plain string literals, passed to `AppFrame` as `FRAME_SETTINGS`) and rejects a bundled dock and any other framed origin. BL-505 reads every policy in `_headers` as a browser does (`src/rules/content-policy.ts`: case-insensitive directive names, first directive wins, frames fall back from `frame-src` to `child-src` to `default-src`, `! Content-Security-Policy` detaches) and holds what may be framed to exactly that origin, or to none while it is empty; it also requires `frame-ancestors`. Framing another origin, a wider policy and a missing `frame-ancestors` are errors at every baseline claim; the migration steps are errors for apps that claim 0.8.0 and warnings below. BL-405 reports Kumo's `Badge` and the removed `.tag-chip` in app code, and its rounded-shape warning skips only the design system's own badge components. `src/review-25-probes.test.ts` holds the adversarial probes from the review of the frame.

## Tests

`fixtures/passing-web/` is a conforming web app and `fixtures/passing-service/` a conforming headless service (service tokens, external resources, no directory, no `alchemy.run.ts`). `src/run-baseline-check.test.ts` copies it, breaks one rule group at a time and checks the finding. The real baseline migrations are copied in at test time.

`fixtures/patterns/` holds the "do" and "don't" examples of the reference site's pattern pages (`apps/reference/src/patterns/registry.ts`). Each "don't" must fail the rule its page names, and each "do" must leave a passing app with no error; `apps/reference/src/patterns/pattern-fixtures.test.ts` copies each into a passing app and checks both. The site shows these same files, so the page and the fixture cannot differ.

The sources use erasable TypeScript only, so `bin/baseline-check.mjs` runs them on Node 24 without a build step.

## Reading the Worker configuration

`cloudflare.config.ts` is imported with Node's type stripping (Node 22.18 or newer) in a child process, and its default export (an object, or a `(ctx) => config` function) is called for the production mode (`isPreview: false`) and the Preview mode (`isPreview: true`). The rules check the two resolved objects, so `cf/config` must resolve from the config's folder (install the project first). Config that throws (an unresolved `cf migrate` TODO) or cannot be evaluated is a BL-701 error with the reason.

An app that still has `wrangler.jsonc` is read through a legacy fallback so its other rules keep reporting, and fails BL-701 with "run `cf migrate`". Remove the fallback in `src/worker-config.ts` (`readLegacyWranglerConfig`) once no app uses it.
