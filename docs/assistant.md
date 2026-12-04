# The assistant panel

<!-- summary: The assistant panel and its setup -->

Every app built from the kit carries a bolt-on AI assistant: a panel docked on the right of every page. It names no product and works with any assistant that serves a web page. The assistant is another site; the app frames it and never bundles it.

## What it is

| Part                     | Where                                                        | What it does                                                                                                                                                                                                                       |
| ------------------------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The panel                | `AssistantPanel` in `@secretcity/ui`, drawn by `AppFrame`    | The right column of the frame: 57px closed (a rail with one icon and a count of what waits on the person), 520px open, a full-width sheet under 768px. One `iframe` from the one configured origin                                 |
| The address              | `service.yaml` `frame.assistant.origin`                      | The one origin the panel frames: https, one origin, not a local host. The same value reaches `AppFrame` (through `src/frame-settings.ts`) and the policy's `frame-src` (baseline `BL-304`, `BL-505`)                               |
| The code setting         | `service.yaml` `frame.assistant.enabled`                     | Left out: an admin decides. `true` or `false` locks the panel on or off in every environment, and the admin switch shows as locked. It reaches the app and the Worker as `ASSISTANT_ENABLED_IN_CODE` in `src/assistant-setting.ts` |
| The admin switch         | Admin, Assistant (`/admin/assistant`)                        | One switch, on or off for everyone, saved in D1 (`app_assistant_panel`, migration `9003`). It takes effect at each person's next page load. On until an admin turns it off                                                         |
| The API                  | `GET /api/app/assistant`, `PUT /api/admin/assistant`         | `{ enabled, source }`, where `source` is `code`, `admin` or `default`. The `PUT` takes `{ enabled }` from an admin only, and answers 409 `assistant-set-in-code` while code locks it                                               |
| Pieces for the assistant | `AssistantToolCall`, `AssistantApproval` in `@secretcity/ui` | For an assistant whose own page is built from the kit: a tool call labelled Reads (information blue) or Changes (change violet), and an approval with the "Needs you" pill as the panel's one red and Approve in solid ink         |

## States

| State      | When                                                        | What the person sees                                                                                                    |
| ---------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Off        | Code or an admin turned it off                              | Nothing: no rail, no header button, nothing loaded                                                                      |
| Not set up | On, but `frame.assistant.origin` is empty or not one origin | The rail; open, "Not connected" and no frame                                                                            |
| Connecting | The frame is loading and has not said it is ready           | "Loading the assistant"; the frame is drawn out of sight                                                                |
| Signed out | No ready message within 8 seconds                           | "Sign in to the assistant", a link that opens it in its own tab, and "Try again": signing in cannot complete in a frame |
| Connected  | The assistant posted `secretcity.dock.ready`                | The assistant's page                                                                                                    |

`assistantPanelState` in `@secretcity/ui` decides the state; the tests cover each one. A panel that was never opened loads nothing; closing it keeps the conversation.

## Turning it on for an app

1. Set `frame.assistant.origin` in `service.yaml` to the assistant's origin. In the kit run `vp run frame:generate`, which writes `src/frame-settings.ts` and the `frame-src` in `public/_headers`; an app in a monorepo edits both by hand. `baseline-check` fails until all three agree.
2. Leave `frame.assistant.enabled` out to let an admin decide, or set it to lock the panel.
3. A person runs `vp run infra:apply <code>`, after `vp run infra:plan` showed the plan and its code.

The older `frame.dockOrigin` key is still read when there is no `frame.assistant` block; the two together are refused.

## What the assistant's side must do

The panel is the app's half. The assistant's origin has to do three things, none of which this repository can check:

- **Allow the apps to frame it.** Its own policy needs `frame-ancestors` listing each app's origin. The panel frames the origin's root (`<origin>/`), so that page is the one that must allow it.
- **Say when it is ready.** Once it has loaded with a signed-in person it posts `{ type: "secretcity.dock.ready" }` to its parent window. The app then shows the frame and sends the context (`secretcity.frame.context`: app id, route, selected entry id). It may also post `{ type: "secretcity.dock.waiting", count }` for the count on the closed rail. The app reads messages only from that origin's own frame.
- **Keep its session cookie usable in a frame.** Signing in cannot complete inside the frame: every hop of a frame's navigation is checked against `frame-src`, which names the assistant's origin and nothing else, so a redirect to a sign-in host is blocked. An app and an assistant on the same site send a `SameSite=Lax` cookie; a Preview on `*.workers.dev` frames it cross-site, so the cookie is sent only if it is `SameSite=None; Secure`, and a browser that blocks third-party cookies will still refuse it.

The message names (`secretcity.dock.*`, `secretcity.frame.context`) are kept from before the panel was generic, so assistants that already speak them keep working.
