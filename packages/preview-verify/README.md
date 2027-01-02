# @secretcity/preview-verify

Verifies a Worker Preview the way an agent should before it asks a person to review: health, the signed-in shell, every page without console errors or failed requests, the contrast audit, and light and dark screenshots at 1280 and 390 px. Part of the delivery pathway ([`docs/delivery.md`](https://github.com/secretcity/secretcity-dev-kit/blob/main/docs/delivery.md)).

```sh
preview-verify --url <preview url> --app-dir <dir> [--pages /,/profile] [--out <dir>] [--health /api/health] [--heading <text>] [--page-timeout <seconds>] [--site] [--expect-unbound-tahanan] [--json]
PREVIEW_URL=<preview url> vp run preview:verify --pages /,/profile   # the template app runs it with --app-dir .
```

- **Auth.** `PREVIEW_VERIFIER_CLIENT_ID` and `PREVIEW_VERIFIER_CLIENT_SECRET` (the `preview-verifier` Access service token) are sent as `CF-Access-Client-Id/Secret` to the Preview's own origin only, never to third-party requests, and are redacted from every message and report. With neither set the run is unauthenticated, which is right for a local `cf dev` server. The app maps the token to a seeded preview user in its preview environment only (`@secretcity/app-worker`, `previewAgent`).
- **Browser.** Headless Chrome through `puppeteer-core`. It uses `CHROME_PATH`, else the usual install (`/Applications/Google Chrome.app` on macOS). Service workers are bypassed, so every navigation reaches the Preview (a PWA's worker would otherwise answer deep links from its cache).
- **Pages.** `--pages` defaults to `/` and `/profile`. List every page and route the change touched. `kind: service` apps in `service.yaml` check only the health route and run without Chrome. The verifier requests that route directly on the Preview origin and treats a redirect as a failed check.
- **Unbound dock.** Use `--expect-unbound-tahanan` only when the Preview intentionally has no Tahanan binding. A direct same-origin fetch or XHR GET to exactly `/_tahanan/health` may return 404. Only that response and its matching Chrome resource diagnostic are ignored. Other failures, including a 503 or a page's own console error, still fail verification. The separate health check always keeps its usual rules.
- **Heading.** `--heading <text>` sets the first line of `report.md` to `## <text>` (default `Verification report`; a leading `##` you type is ignored; the text must be one non-empty line). The UI verifier runs with `--heading "UI verification"` so the comment starts with `## UI verification`, the marker the PR queue tool reads for the UI check. The checks and `report.json` do not change.
- **Page timeout.** One deadline per page (90 seconds by default, adjustable with `--page-timeout <seconds>`) covers the visit, the shell check, the contrast audit and the screenshots. A page that runs past it fails the check "<path> finishes in time" with "page <path> (<mode>) stopped after N s in <step>"; the run goes on with the next page, a fresh browser page replaces the stuck one, and the exit code is 1. A browser call that throws fails only its page. The contrast scroll stops at 40 000 px.
- **Static sites.** `--site` is for a site that is not a kit app, such as the static blog: no health route and no signed-in shell. Both are listed in the report as `skipped` (a skipped check never fails the report), and `--pages` defaults to `/` instead of `/,/profile`. It still runs, per page, the load, console, failed-request and contrast checks, and light and dark screenshots at 1280 and 390 px. `--site` wins over `kind` in `service.yaml`; `--health` is ignored.
- **Output** in `--out` (default `<app-dir>/.cloudflare/preview-verify`): `report.json`, `report.md` and `screenshots/<page>-<light|dark>-<width>.png`. Routes with the same file stem receive distinct names such as `home` and `home--2`. `report.md` starts with `## Verification report` (or the `--heading`), the marker the PR queue tool looks for; paste it into the pull request and fill in its "Looked at" section after viewing the screenshots.
- **Exit code** 0 when every check passes, 1 when one fails, 2 for bad usage or a missing Chrome.

## Checks

With `--site` the first two rows are skipped; the page rows run as written.

| Check                                       | Passes when                                                                                                                |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| health route                                | `GET /api/health` (or `--health`) is 200 with `{ "status": "ok" }`                                                         |
| signed-in shell renders                     | `data-theme` on the root is `secretcity` or `secretcity-ops` (nothing else passes) and the enabled current-user menu exist |
| `<page>` loads                              | both light and dark navigations answer 2xx or 3xx on the Preview origin                                                    |
| `<page>` has no console errors              | no `console.error`, uncaught exception or failed navigation                                                                |
| `<page>` has no failed same-origin requests | same-origin requests complete below 400 except the explicit unbound dock case                                              |
| `<page>` passes the contrast audit          | the in-page audit (text, placeholders, field borders, icons, charts) finds nothing, in light and dark                      |

The audit script (`src/contrast-audit-in-page.js`) is the one from finance's colour pass.

## Tests

`vp -C packages/preview-verify test run` needs no network. The service-worker regression test drives a local server with real Chrome and skips itself when no Chrome is found. The smoke test is opt-in: start the template with `vp run dev`, then run it with `PREVIEW_VERIFY_SMOKE_URL=http://localhost:5173`.
