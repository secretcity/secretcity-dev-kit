import { useEffect } from "react";
import { Outlet, createRootRoute, useRouterState } from "@tanstack/react-router";
import {
  AppFrame,
  BrandMarksProvider,
  CurrentUserMenu,
  DataTipLayer,
  SectionSubnav,
  SiteFrame,
  nameToShow,
} from "@secretcity/ui";
import { APP_FAMILY, APP_NAME, KIT_CREDIT } from "../brand.ts";
import { FRAME_SETTINGS } from "../frame-settings.ts";
import { AppStateProvider, useAppState } from "../lib/app-state.tsx";
import {
  primaryNavigation,
  siteFooterColumns,
  siteNavigation,
  siteSectionHref,
  subnavFor,
} from "../lib/navigation.ts";
import { PatternGuidance } from "../patterns/pattern-guidance.tsx";
import { NOT_FOUND_PAGE, type PageMeta } from "../lib/page-meta.ts";
import { AppLinkButton, renderRouterLink } from "../lib/router-link.tsx";

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
});

/** The person the reference shows in the user menu: nobody signs in to this site. */
const SAMPLE_PERSON = {
  displayName: "Sample person",
  email: "person@example.test",
  role: "admin",
} as const;

function RootLayout() {
  return (
    <AppStateProvider>
      <BrandMarksProvider
        marks={{
          lockup: (
            <span className="reference-mark">
              secretcity<span>.</span>dev
            </span>
          ),
        }}
      >
        <Layout />
      </BrandMarksProvider>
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

const KIT_LINK = (
  <a
    className="text-ink underline decoration-line-strong underline-offset-[3px] hover:decoration-ink"
    href={KIT_CREDIT.href}
    rel="noopener noreferrer"
    target="_blank"
  >
    {KIT_CREDIT.label}
  </a>
);

/**
 * Renders the frame around the matched page. App pages get `AppFrame`: the left rail's grouped
 * navigation, the header and footer rows and the section sub-navigation. Site pages
 * (`frame: "site"`) get `SiteFrame`: the top bar, the page and the footer.
 */
function Layout() {
  const { themePreset, colorMode, setColorMode } = useAppState();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const page = usePageMeta();
  const subnavItems = subnavFor(page.section);

  useEffect(() => {
    const root = document.documentElement;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const applyAppearance = () => {
      if (themePreset === "kumo") {
        root.removeAttribute("data-theme");
      } else {
        root.dataset.theme = themePreset;
      }
      const mode = colorMode === "system" ? (mediaQuery.matches ? "dark" : "light") : colorMode;
      root.dataset.mode = mode;
      root.style.colorScheme = mode;
    };

    applyAppearance();
    if (colorMode === "system") {
      mediaQuery.addEventListener("change", applyAppearance);
      return () => mediaQuery.removeEventListener("change", applyAppearance);
    }

    return undefined;
  }, [colorMode, themePreset]);

  useEffect(() => {
    document.title = `${APP_NAME} · ${page.title}`;
  }, [page.title]);

  const userMenu = (
    <CurrentUserMenu
      colorMode={colorMode}
      onColorModeChange={setColorMode}
      person={SAMPLE_PERSON}
    />
  );
  const brand = { applicationTitle: APP_NAME, family: APP_FAMILY, logoUrl: "" };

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
        brand={brand}
        currentHref={siteSectionHref(pathname)}
        footerBar={KIT_LINK}
        footerColumns={siteFooterColumns}
        footerNote="Patterns for clear, calm data surfaces. Black and white chrome, colour only where it means something."
        nav={siteNavigation}
        renderLink={renderRouterLink}
      >
        <Outlet />
        {page.pattern ? <PatternGuidance id={page.pattern} /> : null}
        <DataTipLayer />
      </SiteFrame>
    );
  }

  return (
    <AppFrame
      assistantEnabled={false}
      brand={brand}
      currentPath={pathname}
      isAdmin={false}
      pageTitle={page.title}
      footerItems={[{ key: "kit", content: KIT_LINK }]}
      primaryNav={primaryNavigation}
      renderLink={renderRouterLink}
      settings={FRAME_SETTINGS}
      signedInAs={nameToShow(SAMPLE_PERSON)}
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
      <div className="flex flex-col gap-8">
        <p className="body max-w-measure text-ink-muted">{page.description}</p>
        <Outlet />
        {page.pattern ? <PatternGuidance id={page.pattern} /> : null}
      </div>
      <DataTipLayer />
    </AppFrame>
  );
}

function NotFoundPage() {
  return <p className="body text-ink-muted">Choose a page from the navigation sidebar.</p>;
}
