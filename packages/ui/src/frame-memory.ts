/**
 * What the frame remembers per app: whether the person left the left rail open, and whether they
 * left the dock open. It is kept in the browser's local storage under the app's id. Storage can be
 * missing or refuse (private windows, blocked site data), so every read and write is guarded and
 * the frame works without it.
 */

/** The two parts of the frame that remember their state. */
export type FramePart = "rail" | "dock";

/** The storage the frame needs: the two calls of `localStorage` it makes. */
export type FrameStorage = Pick<Storage, "getItem" | "setItem">;

/** The key one app's rail or dock is remembered under. */
export function frameMemoryKey(appId: string, part: FramePart): string {
  return `secretcity.frame.${appId.trim() || "app"}.${part}`;
}

/** The browser's local storage, or `undefined` where there is none (a server render, a blocked store). */
export function browserFrameStorage(): FrameStorage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

/** Whether the part was left open; `fallback` when nothing is remembered or storage fails. */
export function readRememberedOpen(
  storage: FrameStorage | undefined,
  appId: string,
  part: FramePart,
  fallback: boolean,
): boolean {
  try {
    const value = storage?.getItem(frameMemoryKey(appId, part));
    return value === "open" ? true : value === "closed" ? false : fallback;
  } catch {
    return fallback;
  }
}

/** Remembers whether the part is open. A failed write is dropped: the frame still works. */
export function rememberOpen(
  storage: FrameStorage | undefined,
  appId: string,
  part: FramePart,
  open: boolean,
): void {
  try {
    storage?.setItem(frameMemoryKey(appId, part), open ? "open" : "closed");
  } catch {
    // Storage is full or blocked; the state lasts for this page only.
  }
}
