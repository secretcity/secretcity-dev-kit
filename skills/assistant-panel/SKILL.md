---
name: assistant-panel
description: Connects an assistant to a kit app's right-hand panel by setting its one origin and keeping the three files that name it in agreement. Use when asked to turn on, point or lock the assistant panel, when baseline-check fails BL-304 or BL-505, or when the panel shows Not connected or Sign in. Not for building the assistant itself.
summary: Connect an assistant to the panel
---

# Assistant panel

Every kit app has a panel on the right of each page that frames one other site: the assistant. The app frames it and never bundles it. [`docs/assistant.md`](../../docs/assistant.md) describes the parts, the states and the assistant's side.

## Procedure

1. Get the assistant's origin from the person: https, one origin, an optional port, nothing after it, and not a local host. If they have none yet, leave it empty; the panel then reads "Not connected".
2. Set `frame.assistant.origin` in `service.yaml`.
3. Run `vp run frame:generate`. It writes `apps/web/src/frame-settings.ts` and the `frame-src` in `apps/web/public/_headers`.
4. Run `vp run frame:check`. These three files must agree: `service.yaml`, `frame-settings.ts` and `_headers`. In a monorepo app that has no generator, edit all three by hand.
5. Decide who controls the switch. Leave `frame.assistant.enabled` out and an admin turns the panel on or off at `/admin/assistant`; set it to `true` or `false` and the code locks it, and the admin switch shows as locked.
6. Run `vp run ready`.

## The rules

- **BL-304.** The panel is one frame from one configured origin. `frame-settings.ts` holds the origin, the app's id and the asset register address as three plain string literals, and `AppFrame` gets `settings={FRAME_SETTINGS}` and nothing else. No source frames another origin, bundles a dock, or loads dock code from elsewhere.
- **BL-505.** `_headers` carries the baseline Content Security Policy. It may let the app frame only `'self'` and the configured origin, and every policy needs `frame-ancestors`.

Both are in [`docs/baseline.md`](../../docs/baseline.md). The older `frame.dockOrigin` key is still read when there is no `frame.assistant` block; setting both is refused.

## What this repository cannot check

Tell the person that the assistant's own site must:

- list each app's origin in its `frame-ancestors`;
- post `{ type: "secretcity.dock.ready" }` to its parent once a signed-in person has loaded it;
- keep its session cookie usable in a frame (`SameSite=None; Secure` for a Preview on `*.workers.dev`).

Signing in cannot complete inside the frame, so a signed-out person sees "Sign in to the assistant" and a link that opens it in its own tab.

## Done when

- `vp run frame:check` and `vp run ready` pass, so the three files agree.
- With the assistant live, the panel shows its page; without it, "Not connected" and no frame.
- You told the person what the assistant's side must do.

## Never

- Never frame an origin other than the configured one, or add a second panel.
- Never edit `frame-settings.ts` or the `frame-src` line by hand in the kit; run the generator.
