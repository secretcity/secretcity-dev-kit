import { useCallback, useEffect, useReducer, useRef, useState, type CSSProperties } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Sidebar, useSidebar } from "@cloudflare/kumo/components/sidebar";
import {
  ArrowSquareOut,
  CaretLineRight,
  ChatCircleDots,
  PlugsConnected,
  SignIn,
} from "@phosphor-icons/react";
import { AbsentBadge, HealthBadge, InfoBadge, KindBadge, NeedsYouBadge } from "./badges.tsx";
import {
  DOCK_READY_TIMEOUT_MS,
  nextDockConnection,
  type DockConnection,
} from "./dock-connection.ts";
import { dockContextMessage, readDockFrameMessage } from "./dock-messages.ts";
import { parseFrameOrigin } from "./frame-settings.tsx";

/** The panel's width when open: twice the open left rail (16.25rem, 260px). */
export const ASSISTANT_PANEL_WIDTH = "520px";

/** @deprecated Use `ASSISTANT_PANEL_WIDTH`. Kept for one release. */
export const DOCK_OPEN_WIDTH = ASSISTANT_PANEL_WIDTH;

/** The panel's default title. It names no product: any assistant can be attached. */
export const DEFAULT_ASSISTANT_TITLE = "Assistant";

/**
 * What the assistant panel shows. `off`: an admin or the app's code turned it off, and nothing is
 * drawn at all. `not-set-up`: no assistant address yet, so the panel is drawn inactive and loads
 * nothing. `connecting`, `signed-out` and `connected` follow the frame's answer
 * ({@link nextDockConnection}).
 */
export type AssistantPanelState = "off" | "not-set-up" | "connecting" | "signed-out" | "connected";

/** The inputs that decide {@link AssistantPanelState}. */
export interface AssistantPanelStateInput {
  /** Whether the panel is switched on for this app (code first, then the admin switch). */
  readonly enabled: boolean;
  /** The configured origin as written; anything that is not one https origin counts as not set up. */
  readonly origin: string;
  /** Where the frame's connection stands. */
  readonly connection: DockConnection;
}

/** The one place the panel's state is decided, so every state can be tested without a browser. */
export function assistantPanelState({
  connection,
  enabled,
  origin,
}: AssistantPanelStateInput): AssistantPanelState {
  if (!enabled) return "off";
  if (parseFrameOrigin(origin) === null) return "not-set-up";
  if (connection === "connected") return "connected";
  if (connection === "signed-out") return "signed-out";
  return "connecting";
}

/** Props for {@link AssistantPanel}. */
export interface AssistantPanelProps {
  /** The app's id: what the assistant is told it is talking about. */
  readonly appId: string;
  /** The app's name, shown in the panel's header row beside the title ("Assistant in <app>"). */
  readonly appName: string;
  /** The one origin the panel frames (`FrameSettings.dockOrigin`). Empty or not an origin: not set up, and no frame is rendered. */
  readonly origin: string;
  /** The pathname of the page on screen. */
  readonly route: string;
  /** The asset register entry id of what is selected on the page. */
  readonly selectedEntryId?: string;
  /** Who is signed in, for the panel's footer row. */
  readonly signedInAs?: string;
  /** The panel's title. Default "Assistant". */
  readonly title?: string;
  /** Whether the panel is open. The frame owns this, so the header row's button can open it too. */
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Grid placement, from the frame. */
  readonly className?: string;
}

/**
 * The assistant panel: a bolt-on AI assistant docked on the right of every page. It is Kumo's
 * `Sidebar` on the right, the left rail's mirror. Closed it is a 57px rail with one icon and a
 * count of what waits on the person; open it is 520px with a header row (the title, the current
 * app and the connection), a body that is one frame from the one configured origin, and a footer
 * row. Under 1,280px it opens over the content instead of pushing it; under 768px it takes the
 * full width (Kumo's sheet).
 *
 * The assistant is another site. It is never bundled into the app: the panel frames that origin's
 * page and tells it three things by `postMessage` (the app, the route, the selected entry). With
 * no origin configured the body says "Not connected" and no frame is rendered. With one, the frame
 * is drawn out of sight while the panel says "Connecting", shown once the assistant posts
 * `secretcity.dock.ready`, and replaced by "Sign in to the assistant" (a link to it in its own
 * tab, and a retry) when no answer comes in time: signing in cannot complete inside a frame.
 *
 * The `off` state is the frame's to draw: `AppFrame` leaves the panel out entirely.
 */
export function AssistantPanel({
  appId,
  appName,
  className,
  onOpenChange,
  open,
  origin,
  route,
  selectedEntryId,
  signedInAs,
  title = DEFAULT_ASSISTANT_TITLE,
}: AssistantPanelProps) {
  return (
    <Sidebar.Provider
      className={`z-50 h-full min-h-0 w-auto [--sidebar-bg:var(--chrome)] ${className ?? ""}`}
      collapsible="icon"
      onOpenChange={onOpenChange}
      open={open}
      side="right"
      style={{ "--sidebar-width": ASSISTANT_PANEL_WIDTH } as CSSProperties}
      variant="sidebar"
    >
      <Sidebar
        aria-label={title}
        className="md:max-xl:w-(--sidebar-width-icon)!"
        contentClassName="md:max-xl:fixed md:max-xl:inset-y-0 md:max-xl:right-0 md:max-xl:z-40"
        data-assistant-panel=""
        data-frame-dock=""
        fullScreenOnMobile
      >
        <PanelParts
          appId={appId}
          appName={appName}
          origin={origin}
          route={route}
          title={title}
          {...(selectedEntryId === undefined ? {} : { selectedEntryId })}
          {...(signedInAs === undefined ? {} : { signedInAs })}
        />
      </Sidebar>
    </Sidebar.Provider>
  );
}

type PanelPartsProps = Pick<
  AssistantPanelProps,
  "appId" | "appName" | "origin" | "route" | "selectedEntryId" | "signedInAs"
> & { readonly title: string };

/** The connection as a pill in the header row: health words in health colours, the wait in blue. */
export function AssistantConnectionBadge({ state }: { readonly state: AssistantPanelState }) {
  if (state === "connected") return <HealthBadge health="healthy" label="Connected" />;
  if (state === "signed-out") return <HealthBadge health="degraded" label="Signed out" />;
  if (state === "connecting") return <InfoBadge>Connecting</InfoBadge>;
  if (state === "not-set-up") return <AbsentBadge>Not connected</AbsentBadge>;
  return <AbsentBadge>Off</AbsentBadge>;
}

/** The panel's three rows. Inside the provider, so it can read whether the panel is open. */
function PanelParts({
  appId,
  appName,
  origin: configuredOrigin,
  route,
  selectedEntryId,
  signedInAs,
  title,
}: PanelPartsProps) {
  const { isMobile, open, openMobile, toggleSidebar } = useSidebar();
  const expanded = isMobile ? openMobile : open;
  const origin = parseFrameOrigin(configuredOrigin);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [waiting, setWaiting] = useState(0);
  const [connection, dispatch] = useReducer(nextDockConnection, "waiting");
  const state = assistantPanelState({ connection, enabled: true, origin: configuredOrigin });
  // Each retry draws a fresh frame.
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    dispatch("retry");
    setAttempt((count) => count + 1);
  }, []);
  // The frame is first drawn when the panel is first opened, and kept after, so closing the panel
  // does not end the conversation. A closed panel that was never opened loads nothing.
  const [everOpened, setEverOpened] = useState(expanded);
  useEffect(() => {
    if (expanded) setEverOpened(true);
  }, [expanded]);

  const sendContext = useCallback(() => {
    if (origin === null) return;
    // To that exact origin, by name: never "*".
    frameRef.current?.contentWindow?.postMessage(
      dockContextMessage(appId, route, selectedEntryId),
      origin,
    );
  }, [appId, origin, route, selectedEntryId]);

  // One small message when the panel opens and when the person moves.
  useEffect(() => {
    if (expanded) sendContext();
  }, [expanded, sendContext]);

  // Listen to that origin's frame only.
  useEffect(() => {
    if (origin === null) return undefined;
    const onMessage = (event: MessageEvent) => {
      const message = readDockFrameMessage(event, origin, frameRef.current?.contentWindow);
      if (message === null) return;
      if (message.type === "secretcity.dock.ready") {
        dispatch("ready");
        sendContext();
      } else setWaiting(message.count);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [origin, sendContext]);

  // No answer in time: the person is most likely not signed in to the assistant, which cannot be
  // done inside the frame. Say so, with a way out, instead of leaving a browser error in the panel.
  useEffect(() => {
    if (origin === null || !everOpened || connection !== "waiting") return undefined;
    const timer = setTimeout(() => dispatch("timed-out"), DOCK_READY_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [origin, everOpened, connection, attempt]);

  const toggleLabel = expanded ? `Close ${title}` : `Open ${title}`;
  return (
    <>
      <Sidebar.Header
        className={`h-16 gap-2 px-3 ${expanded ? "" : "justify-center px-0"}`}
        data-frame-row="header"
      >
        {expanded ? (
          <>
            <h2 className="nav m-0 truncate text-ink">{title}</h2>
            <KindBadge>{appName}</KindBadge>
            <span className="flex-1" />
            <AssistantConnectionBadge state={state} />
          </>
        ) : null}
        <button
          aria-expanded={expanded}
          aria-label={toggleLabel}
          className="flex size-8.5 shrink-0 cursor-pointer items-center justify-center text-ink-muted hover:bg-surface-raised hover:text-ink"
          data-frame-dock-toggle=""
          onClick={toggleSidebar}
          title={toggleLabel}
          type="button"
        >
          {expanded ? (
            <CaretLineRight aria-hidden={true} size={20} />
          ) : (
            <ChatCircleDots aria-hidden={true} size={20} />
          )}
        </button>
      </Sidebar.Header>
      <div
        className={`flex min-h-0 flex-1 flex-col ${expanded ? "bg-surface" : ""}`}
        data-frame-row="body"
      >
        {!expanded && waiting > 0 ? (
          <div className="flex justify-center pt-3">
            <NeedsYouBadge count={waiting} />
          </div>
        ) : null}
        {origin === null ? (
          expanded ? (
            <AssistantNotSetUp />
          ) : null
        ) : everOpened ? (
          <>
            {expanded && connection === "waiting" ? (
              <div
                className="small m-3 flex flex-1 items-center justify-center border border-dashed border-line bg-surface-raised p-6 text-ink-muted"
                data-frame-dock-state="waiting"
                role="status"
              >
                Loading the assistant…
              </div>
            ) : null}
            {expanded && connection === "signed-out" ? (
              <AssistantSignedOut origin={origin} onRetry={retry} title={title} />
            ) : null}
            {/*
             * The one frame. It is drawn while the panel waits, out of sight, because it has to
             * load to answer; it is shown only once the assistant says it is ready, so a browser's
             * "refused to connect" page is never what the person sees. Its sandbox keeps the
             * assistant from navigating the app's window; a popup it opens stays sandboxed, and
             * the "Open in a new tab" link below is the app's own, outside the frame.
             */}
            <iframe
              className={
                expanded && connection === "connected"
                  ? "min-h-0 w-full flex-1 border-0 bg-surface-raised"
                  : "hidden"
              }
              data-frame-dock-state="connected"
              key={attempt}
              onLoad={sendContext}
              ref={frameRef}
              referrerPolicy="strict-origin"
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
              src={`${origin}/`}
              title={title}
            />
          </>
        ) : null}
      </div>
      <Sidebar.Footer
        className="h-16 justify-between gap-3 px-3 max-md:w-full!"
        data-frame-row="footer"
      >
        {expanded ? (
          <>
            <span className="small truncate text-ink-muted">
              {signedInAs ? `Signed in as ${signedInAs}` : "Not signed in"}
            </span>
            {origin === null ? null : (
              <a
                className="nav inline-flex shrink-0 items-center gap-1 text-ink underline decoration-line-strong underline-offset-[3px] hover:decoration-ink"
                href={`${origin}/`}
                rel="noopener noreferrer"
                target="_blank"
              >
                Open in a new tab
                <ArrowSquareOut aria-hidden={true} size={16} />
              </a>
            )}
          </>
        ) : null}
      </Sidebar.Footer>
    </>
  );
}

/** The panel's body while no assistant address is set: drawn inactive, nothing loaded. */
export function AssistantNotSetUp() {
  return (
    <div
      className="m-3 flex flex-1 flex-col items-center justify-center gap-2 border border-dashed border-line bg-surface-raised p-6 text-center whitespace-normal"
      data-frame-dock-state="not-connected"
    >
      <PlugsConnected aria-hidden={true} className="text-ink-muted" size={24} />
      <p className="nav m-0 text-ink">Not connected</p>
      <p className="small m-0 max-w-[36ch] text-ink-muted">
        No assistant address is set for this app yet. Nothing is loaded from another site.
      </p>
    </div>
  );
}

/** Props for {@link AssistantSignedOut}. */
export interface AssistantSignedOutProps {
  /** The assistant's origin: where the link goes. */
  readonly origin: string;
  readonly title: string;
  /** Draws a fresh frame and waits again. */
  readonly onRetry: () => void;
}

/**
 * The panel's state when the assistant did not answer. The usual reason is that the person is not
 * signed in to the assistant's site, and signing in cannot complete inside a frame, so the way on
 * is the assistant in its own tab and then "Try again".
 */
export function AssistantSignedOut({ onRetry, origin, title }: AssistantSignedOutProps) {
  return (
    <div
      className="m-3 flex flex-1 flex-col items-center justify-center gap-3 border border-dashed border-line bg-surface-raised p-6 text-center whitespace-normal"
      data-frame-dock-state="signed-out"
    >
      <SignIn aria-hidden={true} className="text-ink-muted" size={24} />
      <p className="nav m-0 text-ink">Sign in to the assistant</p>
      <p className="small m-0 max-w-[36ch] text-ink-muted">
        {title} did not answer. If you are not signed in to it, open it in its own tab, sign in
        there, then try again here.
      </p>
      <a
        className="nav inline-flex items-center gap-1 text-ink underline decoration-line-strong underline-offset-[3px] hover:decoration-ink"
        href={`${origin}/`}
        rel="noopener noreferrer"
        target="_blank"
      >
        Open the assistant in a new tab
        <ArrowSquareOut aria-hidden={true} size={16} />
      </a>
      <Button onClick={onRetry} size="sm" variant="secondary">
        Try again
      </Button>
    </div>
  );
}

/** @deprecated Use `AssistantSignedOut`. Kept for one release. */
export const DockSignedOut = AssistantSignedOut;
/** @deprecated Use `AssistantSignedOutProps`. Kept for one release. */
export type DockSignedOutProps = AssistantSignedOutProps;
