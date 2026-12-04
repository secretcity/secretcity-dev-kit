import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Sidebar } from "@cloudflare/kumo/components/sidebar";
import { ChatCircleDots } from "@phosphor-icons/react";
import type { ApplicationLogoProps } from "./application-logo.tsx";
import { AssistantPanel, DEFAULT_ASSISTANT_TITLE } from "./assistant-panel.tsx";
import { FrameFooter, type FrameFooterItem } from "./frame-footer.tsx";
import { browserFrameStorage, readRememberedOpen, rememberOpen } from "./frame-memory.ts";
import { FrameSettingsProvider, type FrameSettings } from "./frame-settings.tsx";
import { plainNavLink, type NavLinkRenderer } from "./nav-link.tsx";
import {
  groupPrimaryNav,
  NavTrigger,
  PrimarySidebar,
  visiblePrimaryNav,
  type PrimaryNavInput,
} from "./primary-sidebar.tsx";

/** Props for the frame every secretcity.dev app renders inside. */
export interface AppFrameProps {
  /**
   * The frame settings, from `service.yaml`: the app's id, the asset register's address and the assistant
   * panel's one origin. The standard forms inside the frame read them, the assistant panel frames
   * that origin and no other, and what the frame remembers is kept under the app's id.
   */
  readonly settings: FrameSettings;
  /** The app's tile and name, shown in the left rail's header row; `family` is the line below the name. */
  readonly brand: ApplicationLogoProps & { readonly family?: string };
  /**
   * Primary navigation in the left rail: groups with a label and icon links, as
   * `[{ label: "Portfolio", items: [{ href, label, icon }] }]`. A flat list of links is accepted as
   * one unlabelled group. Secondary navigation does not go here; it goes in `subnav`.
   */
  readonly primaryNav: PrimaryNavInput;
  /** Pathname of the page on screen; marks the current primary item, and is the route the assistant is told. */
  readonly currentPath: string;
  /** The asset register entry id of what is selected on the page, when something is; the assistant is told it. */
  readonly selectedEntryId?: string;
  /** True for an admin: only then are items marked `adminOnly` listed. Default false. */
  readonly isAdmin?: boolean;
  /**
   * The title of the page on screen, at the left of the header row. It is the page's one `h1`:
   * pages do not repeat it as a heading of their own.
   */
  readonly pageTitle?: ReactNode;
  /** Notices under the header row in the content column, normally `NoticeBand`s. */
  readonly notice?: ReactNode;
  /** Controls in the header row before the user menu, such as view toggles. */
  readonly headerActions?: ReactNode;
  /** The header row's far right end in the content column, normally a `CurrentUserMenu`. */
  readonly userMenu?: ReactNode;
  /** Section sub-navigation, normally a `SectionSubnav`, shown horizontally above the content. */
  readonly subnav?: ReactNode;
  /**
   * The app's own items at the right of the content footer. The left end is always the app
   * lockup, `<app name> · <family>` from `brand`, so do not repeat the app name. The footer is one
   * line: items that do not fit fold into a menu.
   */
  readonly footerItems?: readonly FrameFooterItem[];
  /** Whether the left rail starts open (true) or as icons (false) before the person has chosen. Default true. */
  readonly defaultRailOpen?: boolean;
  /** Who is signed in, for the assistant panel's footer row. */
  readonly signedInAs?: string;
  /**
   * Whether the assistant panel is drawn at all. Default true. False is the "off" state: no rail,
   * no header button, nothing loaded. Apps work it out from the code setting and the admin switch
   * (`service.yaml` `frame.assistant.enabled` wins over the stored switch).
   */
  readonly assistantEnabled?: boolean;
  /** The assistant panel's title. Default "Assistant". */
  readonly assistantTitle?: string;
  /** @deprecated Use `assistantTitle`. Kept for one release. */
  readonly dockTitle?: string;
  /**
   * Draws the brand and primary navigation links. Pass the router's link renderer so a click
   * navigates in the browser without reloading; the default is a plain anchor.
   */
  readonly renderLink?: NavLinkRenderer;
  readonly children: ReactNode;
}

/** Under this width both rails leave the grid and open as sheets (Kumo's `md`). */
const NARROW_QUERY = "(max-width: 767px)";

function isNarrowScreen(): boolean {
  return typeof window !== "undefined" && window.matchMedia(NARROW_QUERY).matches;
}

/**
 * Between 768px and 1,279px the open dock lies over the content instead of beside it (the same
 * range as the dock's `md:max-xl` classes).
 */
export const DOCK_OVERLAY_QUERY = "(min-width: 768px) and (max-width: 1279px)";

function subscribeToOverlay(onChange: () => void): () => void {
  const query = window.matchMedia(DOCK_OVERLAY_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** True while the viewport is in the range where the dock overlays the content. */
function useDockOverlays(): boolean {
  return useSyncExternalStore(
    subscribeToOverlay,
    () => window.matchMedia(DOCK_OVERLAY_QUERY).matches,
    () => false,
  );
}

/** What Tab can stop on inside the dock, in order. */
function dockTabStops(): HTMLElement[] {
  const dock = document.querySelector("[data-frame-dock]");
  if (!dock) return [];
  return [
    ...dock.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), iframe:not(.hidden), [tabindex]:not([tabindex="-1"])',
    ),
  ];
}

/** The dock's own toggle, which is there whether the dock is open or closed. */
function focusDockToggle(): void {
  document.querySelector<HTMLElement>("[data-frame-dock] [data-frame-dock-toggle]")?.focus();
}

/**
 * The frame: three columns and three rows, filling the viewport.
 *
 * - Columns: the left rail (57px as icons, 260px open), the content, the assistant panel on the
 *   right (57px closed, 520px open; no column at all when the assistant is off).
 * - Rows: a 64px header row and a 64px footer row that run unbroken across all three columns, and
 *   the body between them. Only the body of the content column scrolls.
 *
 * The left rail is Kumo's `Sidebar`; the dock (the assistant panel) is Kumo's `Sidebar` on the
 * right; the frame is the two of them and a grid. The rail and the dock each remember, per app, whether the person left
 * them open; the dock rests closed. Under 1,280px the dock opens over the content, with a scrim,
 * and holds focus until Escape or a click on the scrim closes it; under 768px both leave the grid
 * and open as sheets from buttons in the header row.
 *
 * The content column is a container (`@container`): an open dock takes 520px from it, so a page
 * lays itself out against the column's width (`@4xl:grid-cols-4`), not the viewport's.
 *
 * It fetches nothing and sets no theme; the app sets `data-theme` and `data-mode` on the root.
 */
export function AppFrame({
  assistantEnabled = true,
  assistantTitle,
  brand,
  children,
  currentPath,
  defaultRailOpen = true,
  dockTitle,
  footerItems = [],
  headerActions,
  isAdmin = false,
  notice,
  pageTitle,
  primaryNav,
  renderLink = plainNavLink,
  selectedEntryId,
  settings,
  signedInAs,
  subnav,
  userMenu,
}: AppFrameProps) {
  const groups = useMemo(
    () => visiblePrimaryNav(groupPrimaryNav(primaryNav), isAdmin),
    [primaryNav, isAdmin],
  );
  const { appId } = settings;
  // Read once: Kumo owns the rail's state after this, and tells us when the person changes it.
  const [railStartsOpen] = useState(() =>
    readRememberedOpen(browserFrameStorage(), appId, "rail", defaultRailOpen),
  );
  const rememberRail = useCallback(
    (open: boolean) => rememberOpen(browserFrameStorage(), appId, "rail", open),
    [appId],
  );
  // The dock rests closed. On a narrow screen it always starts closed, whatever was remembered.
  const title = assistantTitle ?? dockTitle ?? DEFAULT_ASSISTANT_TITLE;
  const [rememberedDockOpen, setDockOpen] = useState(
    () => !isNarrowScreen() && readRememberedOpen(browserFrameStorage(), appId, "dock", false),
  );
  // Off: the panel is not drawn, so it cannot be open, whatever was remembered.
  const dockOpen = assistantEnabled && rememberedDockOpen;
  const changeDock = useCallback(
    (open: boolean) => {
      setDockOpen(open);
      // A sheet opened on a narrow screen is not what the person wants on their desk.
      if (!isNarrowScreen()) rememberOpen(browserFrameStorage(), appId, "dock", open);
    },
    [appId],
  );
  // While the dock lies over the content it behaves as a sheet does: focus moves into it and
  // stays there (everything behind is inert), a scrim covers what it does not, and Escape or a
  // click on the scrim closes it and hands focus back to its toggle.
  const dockOverContent = useDockOverlays() && dockOpen;
  useEffect(() => {
    if (!dockOverContent) return undefined;
    focusDockToggle();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        changeDock(false);
        requestAnimationFrame(focusDockToggle);
        return;
      }
      if (event.key !== "Tab") return;
      // Tab goes round inside the dock: from its last control to its first, and back.
      const stops = dockTabStops();
      const first = stops[0];
      const last = stops.at(-1);
      if (first === undefined || last === undefined) return;
      const active = document.activeElement;
      const inside = active instanceof HTMLElement && stops.includes(active);
      if (!inside || (!event.shiftKey && active === last)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dockOverContent, changeDock]);

  const lockup = brand.family
    ? `${brand.applicationTitle} · ${brand.family}`
    : brand.applicationTitle;

  return (
    <FrameSettingsProvider settings={settings}>
      <Sidebar.Provider
        className="grid h-dvh grid-cols-[auto_minmax(0,1fr)_auto] grid-rows-[4rem_minmax(0,1fr)_4rem] overflow-hidden bg-bg text-ink [--sidebar-bg:var(--chrome)]"
        collapsible="icon"
        defaultOpen={railStartsOpen}
        onOpenChange={rememberRail}
        peekable
        variant="sidebar"
      >
        <a
          className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface focus:p-3"
          href="#main"
          inert={dockOverContent}
        >
          Skip to content
        </a>
        <PrimarySidebar
          brand={brand}
          className="col-start-1 row-span-3 row-start-1"
          currentPath={currentPath}
          groups={groups}
          inert={dockOverContent}
          renderLink={renderLink}
        />
        <header
          className="col-start-2 row-start-1 flex h-16 min-w-0 items-center justify-between gap-3 border-b border-line bg-chrome px-4 sm:px-8"
          data-frame-row="header"
          inert={dockOverContent}
        >
          <div className="flex min-w-0 items-center gap-3">
            <NavTrigger aria-label="Open navigation" className="md:hidden" />
            {pageTitle ? <h1 className="nav m-0 truncate text-ink">{pageTitle}</h1> : null}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {headerActions}
            {userMenu}
            {assistantEnabled ? (
              <Button
                aria-expanded={dockOpen}
                aria-label={`Open ${title}`}
                className="md:hidden"
                icon={ChatCircleDots}
                onClick={() => changeDock(true)}
                shape="square"
                variant="ghost"
              />
            ) : null}
          </div>
        </header>
        <div
          className="@container col-start-2 row-start-2 flex min-h-0 min-w-0 flex-col overflow-y-auto bg-bg"
          data-frame-row="body"
          inert={dockOverContent}
        >
          {notice}
          {subnav ? (
            <div className="mx-auto w-full max-w-page px-4 pt-4 sm:px-8">{subnav}</div>
          ) : null}
          <main className="mx-auto w-full max-w-page flex-1 px-4 py-8 sm:px-8" id="main">
            {children}
          </main>
        </div>
        <FrameFooter
          className="col-start-2 row-start-3"
          inert={dockOverContent}
          items={footerItems}
          lockup={lockup}
        />
        {dockOpen ? (
          // The scrim, drawn only in the range where the dock overlays the content.
          <div
            aria-hidden={true}
            className="fixed inset-0 z-[45] hidden bg-bg/70 md:max-xl:block"
            data-frame-dock-scrim=""
            onClick={() => changeDock(false)}
          />
        ) : null}
        {assistantEnabled ? (
          <AssistantPanel
            appId={appId}
            appName={brand.applicationTitle}
            className="col-start-3 row-span-3 row-start-1"
            onOpenChange={changeDock}
            open={dockOpen}
            origin={settings.dockOrigin}
            route={currentPath}
            title={title}
            {...(selectedEntryId === undefined ? {} : { selectedEntryId })}
            {...(signedInAs === undefined ? {} : { signedInAs })}
          />
        ) : null}
      </Sidebar.Provider>
    </FrameSettingsProvider>
  );
}
