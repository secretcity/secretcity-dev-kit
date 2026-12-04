# @secretcity/preview-verify

Verifies a Worker Preview the way an agent should before it asks a person to review: health, the signed-in shell, every page without console errors or failed requests, the contrast audit, and light and dark screenshots at 1280 and 390 px (a desktop width, and a phone width that sits under the 640 and 768 px layout rules). Part of the delivery pathway ([`docs/delivery.md`](https://github.com/secretcity/secretcity-dev-kit/blob/main/docs/delivery.md)).

```sh
preview-verify --url <preview url> --app-dir <dir> [--pages /,/profile] [--out <dir>] [--health /api/health] [--heading <text>] [--page-timeout <seconds>] [--site] [--json]
PREVIEW_URL=<preview url> vp run preview:verify --pages /,/profile   # the template app runs it with --app-dir .
```

- **Auth.** `PREVIEW_VERIFIER_CLIENT_ID` and `PREVIEW_VERIFIER_CLIENT_SECRET` (the `preview-verifier` Access service token) are sent as `CF-Access-Client-Id/Secret` to the Preview's own origin only, never to third-party requests, and are redacted from every message and report. With neither set the run is unauthenticated, which is right for a local `cf dev` server. The app maps the token to a seeded preview user in its preview environment only (`@secretcity/app-worker`, `previewAgent`).
- **Browser.** Headless Chrome through `puppeteer-core`. It uses `CHROME_PATH`, else the usual install (`/Applications/Google Chrome.app` on macOS). Service workers are bypassed, so every navigation reaches the Preview (a PWA's worker would otherwise answer deep links from its cache).
- **Pages.** `--pages` defaults to `/` and `/profile`. List every page and route the change touched. `kind: service` apps in `service.yaml` get the health check only.
- **Heading.** `--heading <text>` sets the first line of `report.md` to `## <text>` (default `Verification report`; a leading `##` you type is ignored; the text must be one non-empty line). The UI verifier runs with `--heading "UI verification"` so the comment starts with `## UI verification`, so a second report can be told apart from the first. The checks and `report.json` do not change.
- **Page timeout.** One deadline per page and colour mode (90 seconds; `--page-timeout <seconds>` changes it) covers the visit, the shell check, the contrast audit and the screenshots. A page that runs past it fails the check "<path> finishes in time" with "page <path> (<mode>) stopped after N s in <step>"; the run goes on with the next page, a fresh browser page replaces the stuck one, and the exit code is 1. A browser call that throws fails only its page. The contrast scroll stops at 40 000 px.
- **Static sites.** `--site` is for a site that is not a kit app, such as the static blog: no health route and no signed-in shell. Both are listed in the report as `skipped` (a skipped check never fails the report), and `--pages` defaults to `/` instead of `/,/profile`. It still runs, per page, the load, console, failed-request and contrast checks, and light and dark screenshots at 1280 and 390 px. `--site` wins over `kind` in `service.yaml`; `--health` is ignored.
- **Output** in `--out` (default `<app-dir>/.cloudflare/preview-verify`): `report.json`, `report.md` and `screenshots/<page>-<light|dark>-<width>.png`. `report.md` starts with `## Verification report` (or the `--heading`), the marker that identifies the report; paste it into the pull request and fill in its "Looked at" section after viewing the screenshots.
- **Exit code** 0 when every check passes, 1 when one fails, 2 for bad usage or a missing Chrome.

## Checks

With `--site` the first two rows are skipped; the page rows run as written.

| Check                                       | Passes when                                                                                                                     |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| health route                                | `GET /api/health` (or `--health`) is 200 with `{ "status": "ok" }`                                                              |
| signed-in shell renders                     | `data-theme` on the root equals `service.yaml` `brand.theme` (`secretcity` when unset) and the enabled current-user menu exists |
| `<page>` loads                              | the navigation answers 2xx or 3xx and stays on the Preview's origin                                                             |
| `<page>` has no console errors              | no `console.error`, uncaught exception or failed navigation                                                                     |
| `<page>` has no failed same-origin requests | every same-origin request completes below 400                                                                                   |
| `<page>` passes the contrast audit          | the in-page audit (text, placeholders, field borders, icons, charts) finds nothing, in light and dark                           |

The audit script is `src/contrast-audit-in-page.js`.

## Tests

`vp -C packages/preview-verify test run` needs no network. The service-worker regression test drives a local server with real Chrome and skips itself when no Chrome is found. The smoke test is opt-in: start the template with `vp run dev`, then run it with `PREVIEW_VERIFY_SMOKE_URL=http://localhost:5173`.
