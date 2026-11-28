import { createContext, useContext, type ReactNode } from "react";

/**
 * The settings every app gives the frame, from one place: `service.yaml` `app` and `frame`. The
 * same record sets the Content Security Policy's `frame-src` (baseline BL-304 and BL-505), so the
 * assistant panel can only ever frame the origin the policy allows.
 */
export interface FrameSettings {
  /** The app's id (`service.yaml` `app`). Sent to the assistant, and keys what the frame remembers. */
  readonly appId: string;
  /** The asset register's address, such as `https://assets.example.com`. Empty until the asset register is deployed: asset names then render without a link. */
  readonly atlasUrl: string;
  /**
   * The one origin the assistant panel frames (`service.yaml` `frame.assistant.origin`), such as
   * `https://assistant.example.com`. Empty until an assistant is deployed: the panel then shows
   * "Not connected" and renders no frame. The name is kept from before the panel was generic.
   */
  readonly dockOrigin: string;
}

/** Settings for a tree with no frame around it: no asset register, no assistant. */
export const UNCONFIGURED_FRAME_SETTINGS: FrameSettings = {
  appId: "",
  atlasUrl: "",
  dockOrigin: "",
};

const FrameSettingsContext = createContext<FrameSettings>(UNCONFIGURED_FRAME_SETTINGS);

/** Props for {@link FrameSettingsProvider}. */
export interface FrameSettingsProviderProps {
  readonly settings: FrameSettings;
  readonly children: ReactNode;
}

/**
 * Hands the frame settings to the standard forms below it. `AppFrame` renders one, so a page
 * inside the frame needs nothing; a story or a test wraps its own.
 */
export function FrameSettingsProvider({ children, settings }: FrameSettingsProviderProps) {
  return <FrameSettingsContext.Provider value={settings}>{children}</FrameSettingsContext.Provider>;
}

/** The frame settings in force: the app's, or the unconfigured ones outside a frame. */
export function useFrameSettings(): FrameSettings {
  return useContext(FrameSettingsContext);
}

/**
 * An origin as the frame accepts it: `https://host` or `https://host:port`, nothing after it.
 * Anything else (a path, a wildcard, plain http, a local host, credentials) is refused and returns
 * `null`, which the assistant panel treats as not connected. baseline-check and the kit's generator apply the
 * same test to `service.yaml`.
 */
export function parseFrameOrigin(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.origin !== trimmed || url.protocol !== "https:") return null;
  // One named host: no wildcard, no address in brackets or digits, not this machine.
  if (url.hostname === "localhost" || /^[\d.]+$/.test(url.hostname)) return null;
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(url.hostname) ? url.origin : null;
}

/**
 * The address of an entry's page in the asset register, or `null` when there is no asset register address or no entry
 * id. This is the one place the link is built: `<atlasUrl>/entries/<id>`.
 */
export function atlasEntryHref(atlasUrl: string, entryId: string | undefined): string | null {
  const base = atlasUrl.trim().replace(/\/+$/, "");
  const id = entryId?.trim() ?? "";
  if (id === "") return null;
  let parsed: URL;
  try {
    parsed = new URL(base);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  return `${base}/entries/${encodeURIComponent(id)}`;
}
