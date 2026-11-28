/**
 * What crosses between a page and the assistant panel's frame (docs/assistant.md). The page
 * tells the frame three things and nothing else: which app, which route, which entry is selected.
 * It posts them to the one configured origin, by name, and reads messages from that origin's frame
 * only.
 */

/** The message a page sends the assistant's frame when the panel opens and when the person moves. */
export interface DockContextMessage {
  readonly type: "secretcity.frame.context";
  readonly version: 1;
  /** The app's id (`service.yaml` `app`). */
  readonly app: string;
  /** The pathname of the page on screen. No query string and no fragment. */
  readonly route: string;
  /** The asset register entry id of what is selected on the page, or `null`. */
  readonly entry: string | null;
}

/** Builds the context message. This is everything the page tells the frame. */
export function dockContextMessage(
  appId: string,
  route: string,
  selectedEntryId: string | undefined,
): DockContextMessage {
  const path = route.split(/[?#]/)[0] ?? "";
  return {
    type: "secretcity.frame.context",
    version: 1,
    app: appId,
    route: path === "" ? "/" : path,
    entry: selectedEntryId?.trim() ? selectedEntryId.trim() : null,
  };
}

/**
 * What the frame may tell the page: that it is ready for the context (the page then sends it
 * again), and how many things wait on the person (the count on the closed rail).
 */
export type DockFrameMessage =
  | { readonly type: "secretcity.dock.ready" }
  | { readonly type: "secretcity.dock.waiting"; readonly count: number };

/** The parts of a `MessageEvent` the page reads. */
export interface IncomingMessage {
  readonly origin: string;
  readonly source: unknown;
  readonly data: unknown;
}

/**
 * Reads a message from the assistant's frame. It is accepted only when it comes from the configured
 * origin, exactly, and from the frame's own window, and has one of the two known shapes. Anything
 * else returns `null` and is ignored: another origin, another window, an unknown type, a count
 * that is not a whole number from 0 to 999.
 */
export function readDockFrameMessage(
  event: IncomingMessage,
  dockOrigin: string,
  frameWindow: unknown,
): DockFrameMessage | null {
  if (dockOrigin === "" || event.origin !== dockOrigin) return null;
  if (frameWindow === null || frameWindow === undefined || event.source !== frameWindow)
    return null;
  const data = event.data;
  if (data === null || typeof data !== "object") return null;
  const type = "type" in data ? data.type : undefined;
  if (type === "secretcity.dock.ready") return { type };
  if (type === "secretcity.dock.waiting") {
    const count = "count" in data ? data.count : undefined;
    return typeof count === "number" && Number.isInteger(count) && count >= 0 && count <= 999
      ? { type, count }
      : null;
  }
  return null;
}
