import {
  BookOpen,
  ChartLine,
  House,
  FlowArrow,
  GearSix,
  HardDrives,
  Layout,
  Shapes,
  Pulse,
  Stack,
  SquaresFour,
  Table,
  type Icon,
} from "@phosphor-icons/react";
import type {
  DocsNavItem,
  PrimaryNavGroup,
  SectionSubnavItem,
  SiteFooterColumn,
  SiteLink,
} from "@secretcity/ui";
import type { SiteSection } from "./site-map.ts";
import {
  ADMIN_PAGES,
  BLOCK_PAGES,
  GUIDE_PAGES,
  PATTERN_PAGES,
  SECTION_TITLES,
  pageFor,
  pagesIn,
} from "./site-map.ts";

/**
 * Every list here is derived from the site map (`site-map.ts`), so a page has one label in the rail,
 * the top bar, the footer and the guides side navigation. Only the rail's icons are added here,
 * by path.
 */

/** The rail's icons, by path. A page in the rail needs one. */
const RAIL_ICONS: Readonly<Record<string, Icon>> = {
  "/": House,
  "/guides": BookOpen,
  "/patterns": SquaresFour,
  "/patterns/charts": ChartLine,
  "/patterns/status": Pulse,
  "/patterns/tables": Table,
  "/patterns/detail": HardDrives,
  "/patterns/flows": FlowArrow,
  "/patterns/components": Shapes,
  "/patterns/shell": Layout,
  "/kumo": Stack,
  "/admin/users": GearSix,
};

function railIcon(path: string): Icon {
  const icon = RAIL_ICONS[path];
  if (!icon) throw new Error(`No rail icon for ${path}: add it to RAIL_ICONS in navigation.ts.`);
  return icon;
}

/**
 * The left rail's primary navigation in the app frame: labelled groups of icon links. Kit (Home
 * and the guides, which are site pages, so a reader in the app frame can reach them), the pattern
 * pages, the building blocks, then administration. The profile is in the user menu.
 */
export const primaryNavigation: readonly PrimaryNavGroup[] = [
  {
    label: SECTION_TITLES.start,
    items: [
      { href: "/", label: pageFor("/").title, icon: railIcon("/") },
      {
        href: "/guides",
        label: pageFor("/guides").title,
        icon: railIcon("/guides"),
        activePrefix: "/guides",
      },
    ],
  },
  {
    label: SECTION_TITLES.patterns,
    items: PATTERN_PAGES.map((page) => ({
      href: page.path,
      label: page.title,
      icon: railIcon(page.path),
    })),
  },
  {
    label: SECTION_TITLES.blocks,
    items: BLOCK_PAGES.map((page) => ({
      href: page.path,
      label: page.title,
      icon: railIcon(page.path),
      ...(page.path === "/kumo" ? { activePrefix: "/kumo" } : {}),
    })),
  },
  {
    // One link for the section, to its first page: the admin pages share a sub-navigation.
    label: SECTION_TITLES.admin,
    items: [
      {
        href: ADMIN_PAGES[0]?.path ?? "/admin/users",
        label: "Admin",
        icon: railIcon("/admin/users"),
        activePrefix: "/admin",
        adminOnly: true,
      },
    ],
  },
];

function linkTo(path: string): SiteLink {
  return { href: path, label: pageFor(path).title };
}

/** The site frame's main navigation in the top bar: Home, Guides, Patterns. */
export const siteNavigation: readonly SiteLink[] = ["/", "/guides", "/patterns"].map(linkTo);

/** The top-bar link a site page belongs under: `/guides/charts` is under Guides. */
export function siteSectionHref(pathname: string): string {
  const match = siteNavigation
    .filter((link) => link.href !== "/")
    .find((link) => pathname === link.href || pathname.startsWith(`${link.href}/`));
  return match?.href ?? "/";
}

const FOOTER_SECTIONS: readonly SiteSection[] = ["start", "guides", "patterns", "blocks"];

/** The site footer's link columns: one per section. */
export const siteFooterColumns: readonly SiteFooterColumn[] = FOOTER_SECTIONS.map((section) => ({
  title: SECTION_TITLES[section],
  links: pagesIn(section).map((page) => linkTo(page.path)),
}));

/** The guides' side navigation: the section page and its pages. */
export const guidesNavigation: DocsNavItem = {
  label: pageFor("/guides").title,
  href: "/guides",
  children: GUIDE_PAGES.filter((page) => page.path !== "/guides").map((page) => ({
    label: page.title,
    href: page.path,
  })),
};

const adminSectionNavigation: readonly SectionSubnavItem[] = ADMIN_PAGES.map((page) => ({
  href: page.path,
  label: page.title,
}));

/** The sub-navigation of a section, shown horizontally in the page; undefined for pages outside one. */
export function subnavFor(
  section: SiteSection | undefined,
): { readonly label: string; readonly items: readonly SectionSubnavItem[] } | undefined {
  if (section === "admin") return { label: "Admin", items: adminSectionNavigation };
  return undefined;
}
