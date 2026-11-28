/**
 * Whether the assistant panel's frame is talking to us. A frame from another origin cannot be looked into,
 * so the only sign that the assistant loaded and has a signed-in person is the message it sends:
 * `secretcity.dock.ready`. Until it arrives the panel shows "Connecting"; when it does not arrive
 * in time the panel shows a signed-out state with a link that opens the assistant in its own tab.
 *
 * That last state is the expected one for a person with no session on the assistant's host: signing in
 * cannot complete inside the frame. Every hop of a frame's navigation is checked against
 * `frame-src`, which names the assistant's origin and nothing else, so the redirect to the Access team
 * domain is blocked, and the Access sign-in page refuses to be framed in any case.
 */
export type DockConnection = "waiting" | "connected" | "signed-out";

/** What can happen to the connection. */
export type DockConnectionEvent = "ready" | "timed-out" | "retry";

/** How long the panel waits for `secretcity.dock.ready` after the frame is drawn. */
export const DOCK_READY_TIMEOUT_MS = 8000;

/**
 * The next state. `ready` connects from any state (a late answer still counts); a timeout only
 * ends a wait; `retry` starts the wait again with a fresh frame.
 */
export function nextDockConnection(
  state: DockConnection,
  event: DockConnectionEvent,
): DockConnection {
  if (event === "ready") return "connected";
  if (event === "retry") return "waiting";
  return state === "waiting" ? "signed-out" : state;
}
