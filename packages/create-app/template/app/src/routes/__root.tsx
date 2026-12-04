import { useEffect } from "react";
import { Outlet, createRootRoute, useRouterState } from "@tanstack/react-router";
import {
  AppFrame,
  CurrentUserMenu,
  DataTipLayer,
  SectionSubnav,
  SiteFrame,
  nameToShow,
} from "@secretcity/ui";
import { APP_FAMILY, KIT_CREDIT } from "../brand.ts";
import { FRAME_SETTINGS } from "../frame-settings.ts";
import { resolveAppAppearance } from "../lib/app-appearance.ts";
import { AppStateProvider, useAppState } from "../lib/app-state.tsx";
import { AppRefusalPage } from "../pages/app-refusal-page.tsx";
import type { AppProfile } from "../lib/app-profile.ts";
import {
  primaryNavigation,
  siteFooterColumns,
  siteNavigation,
  siteSectionHref,
  subnavFor,
} from "../lib/navigation.ts";
import { MarkdownActions, markdownPageFor } from "../lib/markdown-actions.tsx";
import { NOT_FOUND_PAGE, type PageMeta } from "../lib/page-meta.ts";
import { AppLinkButton, renderRouterLink } from "../lib/router-link.tsx";

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});

function RootLayout() {
  return (
    <AppStateProvider>
      <Layout />
    </AppStateProvider>
  );
}

/** The page the deepest matched route declared; the not-found page when nothing matched. */
function usePageMeta(): PageMeta {
  return useRouterState({
    select: (state) => {
      for (let index = state.matches.length - 1; index >= 0; index -= 1) {
        const page = state.matches[index]?.staticData.page;
        if (page) return page;
      }
      return NOT_FOUND_PAGE;
    },
  });
}

// The footer credit comes from service.yaml `brand.credit` (generated into brand.ts); none when it
// is false.
const KIT_LINK = KIT_CREDIT ? (
  <a
    className="text-ink underline decoration-line-strong underline-offset-[3px] hover:decoration-ink"
    href={KIT_CREDIT.href}
    rel="noopener noreferrer"
    target="_blank"
  >
    {KIT_CREDIT.label}
  </a>
) : undefined;

/**
 * Renders the frame around the matched page. App pages get `AppFrame`: the left rail's grouped
 * navigation, the header and footer rows, the section sub-navigation and the assistant panel. Site pages
 * (`frame: "site"`) get `SiteFrame`: the top bar, the page and the footer.
 */
function Layout() {
  const { settings, assistant, profile, refusal, colorMode, setColorMode } = useAppState();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const page = usePageMeta();
  const subnavItems = subnavFor(page.section);
  // A page with a Markdown edition gets the same two buttons: in the header row of the app frame,
  // and in a row above the page in the site frame.
  const markdownPath = refusal ? undefined : markdownPageFor(pathname);

  useEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const applyAppearance = () => {
      const appearance = resolveAppAppearance(settings, colorMode, mediaQuery.matches);
      if (appearance.themePreset === "kumo") {
        root.removeAttribute("data-theme");
      } else {
        root.dataset.theme = appearance.themePreset;
      }
      root.dataset.mode = appearance.colorMode;
      root.style.colorScheme = appearance.colorMode;
    };

    applyAppearance();
    if (colorMode === "system") {
      mediaQuery.addEventListener("change", applyAppearance);
      return () => mediaQuery.removeEventListener("change", applyAppearance);
    }

    return undefined;
  }, [colorMode, settings.themePreset]);

  useEffect(() => {
    document.title = `${settings.applicationTitle} · ${page.title}`;
  }, [page.title, settings.applicationTitle]);

  const userMenu = (
    <CurrentUserMenu
      colorMode={colorMode}
      profileHref="/profile"
      onColorModeChange={(next) => void setColorMode(next)}
      person={profile ? personFromProfile(profile) : null}
    />
  );
  const body = refusal ? (
    <AppRefusalPage refusal={refusal} appName={settings.applicationTitle} />
  ) : null;

  if (page.frame === "site") {
    return (
      <SiteFrame
        actions={
          <span className="flex items-center gap-3">
            <span className="hidden sm:inline-flex">
              <AppLinkButton href="/patterns" size="sm" variant="primary">
                Open the patterns
              </AppLinkButton>
            </span>
            {userMenu}
          </span>
        }
        brand={{
          applicationTitle: settings.applicationTitle,
          family: APP_FAMILY,
          logoUrl: settings.applicationLogoUrl,
        }}
        currentHref={siteSectionHref(pathname)}
        footerBar={KIT_LINK}
        footerColumns={siteFooterColumns}
        footerNote="Patterns for clear, calm data surfaces. Neutral chrome, colour only where it means something."
        nav={siteNavigation}
        renderLink={renderRouterLink}
      >
        {markdownPath ? (
          <div className="mx-auto flex w-full max-w-[1280px] justify-end px-6 pt-4">
            <MarkdownActions path={markdownPath} />
          </div>
        ) : null}
        {body ?? <Outlet />}
        <DataTipLayer />
      </SiteFrame>
    );
  }

  return (
    <AppFrame
      assistantEnabled={assistant?.enabled ?? false}
      brand={{
        applicationTitle: settings.applicationTitle,
        family: APP_FAMILY,
        logoUrl: settings.applicationLogoUrl,
      }}
      currentPath={pathname}
      isAdmin={profile?.role === "admin"}
      pageTitle={page.title}
      headerActions={markdownPath ? <MarkdownActions path={markdownPath} /> : undefined}
      footerItems={KIT_LINK ? [{ key: "kit", content: KIT_LINK }] : []}
      primaryNav={primaryNavigation}
      renderLink={renderRouterLink}
      settings={FRAME_SETTINGS}
      {...(profile ? { signedInAs: nameToShow(personFromProfile(profile)) } : {})}
      subnav={
        subnavItems ? (
          <SectionSubnav
            ariaLabel={`${subnavItems.label} section pages`}
            currentPath={pathname}
            items={subnavItems.items}
            renderLink={renderRouterLink}
          />
        ) : undefined
      }
      userMenu={userMenu}
    >
      {body ?? (
        <div className="flex flex-col gap-8">
          <p className="body max-w-measure text-ink-muted">{page.description}</p>
          <Outlet />
        </div>
      )}
      <DataTipLayer />
    </AppFrame>
  );
}

function NotFoundPage() {
  return <p className="body text-ink-muted">Choose a page from the navigation sidebar.</p>;
}

function personFromProfile(profile: AppProfile) {
  return {
    displayName: profile.displayName,
    email: profile.email,
    role: profile.role,
  };
}
