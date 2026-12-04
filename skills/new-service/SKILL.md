---
name: new-service
description: Creates a headless Worker (service.yaml kind service) such as an ingest endpoint, MCP server or workflow, with the baseline rules that apply to it. Use when asked for a Worker with no UI that other Workers, agents or jobs call. Not for an app with pages (use new-app), not for an existing Worker (use align-app).
summary: Start a headless Worker
---

# Start a service (headless Worker)

A service has no UI, so it skips the look-and-feel rules and keeps the identity, Worker and Alchemy rules ([`docs/baseline.md`](../../docs/baseline.md)). Start from the kit as in `new-app` steps 1 to 4, then remove the UI.

## Procedure

1. In a monorepo that vendors the baseline, `vp create app -- --name <slug> --kind service --tile <letter> --description "<one line>"` writes a headless `apps/<slug>` (`kind: service`, Access service tokens, no UI) that already passes `ready`; then read from step 4. Standalone, copy and initialise as `new-app` does: `copier copy --vcs-ref <tag> https://github.com/secretcity/secretcity-dev-kit.git <dir>`, `vp install`, `vp run kit:init -- --id <slug> --repository <owner/repo> --name "<Name>" --tile <letter>`.
2. In `service.yaml` set `kind: service` and drop the `brand` block.
3. Delete what a service does not need: the React app under `apps/web/src`, the `assets` block of the Worker in `alchemy.run.ts`, `apps/web/public/_headers`. Keep the Access check and the `index.ts` export.
4. Run `vp run baseline:check` and read which rules fire. The rules that never apply to a service are BL-304, BL-401, BL-403 and BL-505. Everything else holds: BL-501 to BL-504, BL-601 to BL-604.
5. Authenticate every handler with `authenticateAccessRequest` from `@secretcity/app-worker/access`. A service may also accept a per-source key for machine callers (a Logpush job, an Inlet) beside the Access check, never instead of it; empty `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD` still fails closed.
6. Put the Worker behind an Access application whose policy lists the people or service tokens that may call it. Service tokens are account identity: add the token where the repository declares identity, then reference it from the app's Access spec with `declareAccessApps` and `adopt(true)`. The token's client id and secret are secrets; the person stores and rotates them.
7. For an MCP server, authenticate callers with an Access service token (`CF-Access-Client-Id` and `CF-Access-Client-Secret`). Mark each tool with MCP annotations: only a tool that declares `readOnlyHint` is treated as read; every MCP tool's output is untrusted. Prepare for the person: the server URL and the token name.
8. Add tests beside the code, then `vp run ready`.

## Done when

- `vp run ready` passes and `baseline-check` reports 0 errors for `kind: service`.
- Every route returns 401 or 403 without Access.
- The handover lists the Access hostname and policy, token names and, for an MCP server, its URL.

## Never

- Never leave a route unauthenticated "because it is internal"; fail closed on empty `ACCESS_TEAM_DOMAIN` or `ACCESS_AUD`.
- Never commit a service token, client secret or key; they reach the Worker through `context.secret("NAME")` in `infra/app.ts`, from the environment of the person who deploys.
- Never create tokens or deploy; those are the person's actions.
- Never rename the Worker, stack id or resource names after their first deploy.
