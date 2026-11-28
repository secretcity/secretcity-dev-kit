import {
  BookOpen,
  ChartLine,
  FlowArrow,
  GearSix,
  HardDrives,
  Layout,
  Palette,
  Pulse,
  Shapes,
  SquaresFour,
  Stack,
  Table,
} from "@phosphor-icons/react";
import type {
  DocsNavItem,
  PrimaryNavGroup,
  SectionSubnavItem,
  SiteFooterColumn,
  SiteLink,
} from "@secretcity/ui";
import type { AppSection } from "./page-meta.ts";

/**
 * The left rail's primary navigation in the app frame: labelled groups of icon links. Add an entry
 * here when a page needs a top-level place; pages that belong under one go in its section
 * sub-navigation below. The pattern pages come first; the reference pages (colour, guides, the
 * Kumo showcase and the shell) after them.
 */
export const primaryNavigation: readonly PrimaryNavGroup[] = [
  {
    label: "Patterns",
    items: [
      { href: "/patterns", label: "Overview", icon: SquaresFour },
      { href: "/patterns/charts", label: "Charts", icon: ChartLine },
      { href: "/patterns/status", label: "Status", icon: Pulse },
      { href: "/patterns/services", label: "Services", icon: Table },
      { href: "/patterns/flows", label: "Flows and map", icon: FlowArrow },
      { href: "/patterns/services/service-a", label: "Service A", icon: HardDrives },
    ],
  },
  {
    label: "Reference",
    items: [
      { href: "/colour", label: "Colour", icon: Palette },
      { href: "/guides", label: "Guides", icon: BookOpen, activePrefix: "/guides" },
      { href: "/components", label: "Components", icon: Shapes },
      { href: "/kumo", label: "Kumo components", icon: Stack, activePrefix: "/kumo" },
      { href: "/shell", label: "Shell", icon: Layout },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/admin", label: "Admin", icon: GearSix, activePrefix: "/admin", adminOnly: true },
    ],
  },
];

/** The site frame's main navigation in the top bar. */
export const siteNavigation: readonly SiteLink[] = [
  { href: "/", label: "Home" },
  { href: "/guides", label: "Guides" },
  { href: "/patterns", label: "Patterns" },
  { href: "/colour", label: "Colour" },
];

/** The top-bar link a site page belongs under: `/guides/data-display` is under Guides. */
export function siteSectionHref(pathname: string): string {
  const match = siteNavigation
    .filter((link) => link.href !== "/")
    .find((link) => pathname === link.href || pathname.startsWith(`${link.href}/`));
  return match?.href ?? "/";
}

/** The site footer's link columns. */
export const siteFooterColumns: readonly SiteFooterColumn[] = [
  {
    title: "Start",
    links: [
      { href: "/", label: "Home" },
      { href: "/guides", label: "Guides" },
      { href: "/colour", label: "Colour" },
    ],
  },
  {
    title: "Patterns",
    links: [
      { href: "/patterns", label: "Overview dashboard" },
      { href: "/patterns/charts", label: "Charts" },
      { href: "/patterns/status", label: "Status lines" },
      { href: "/patterns/services", label: "Tables" },
      { href: "/patterns/flows", label: "Flows and maps" },
      { href: "/patterns/services/service-a", label: "Detail view" },
      { href: "/components", label: "Components" },
    ],
  },
  {
    title: "Guides",
    links: [
      { href: "/guides/data-display", label: "Data display" },
      { href: "/guides/data-display/choosing-a-chart", label: "Choosing a chart" },
      { href: "/kumo", label: "Kumo components" },
    ],
  },
];

/** The guides' side navigation: the section, its pages, and their pages. */
export const guidesNavigation: DocsNavItem = {
  label: "Guides",
  href: "/guides",
  children: [
    {
      label: "Data display",
      href: "/guides/data-display",
      children: [{ label: "Choosing a chart", href: "/guides/data-display/choosing-a-chart" }],
    },
    { label: "Colour", href: "/colour" },
    { label: "Components", href: "/components" },
    { label: "Kumo components", href: "/kumo" },
  ],
};

const kumoSectionNavigation: readonly SectionSubnavItem[] = [
  { href: "/kumo", label: "Overview" },
  { href: "/kumo/structure", label: "Structure" },
  { href: "/kumo/navigation", label: "Navigation" },
  { href: "/kumo/components", label: "Components" },
  { href: "/kumo/themes", label: "Themes" },
  { href: "/kumo/metrics", label: "Graphics & metrics" },
];

const adminSectionNavigation: readonly SectionSubnavItem[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/theme", label: "Theme" },
  { href: "/admin/assistant", label: "Assistant" },
];

/** The sub-navigation of a section, shown horizontally in the page; undefined for pages outside one. */
export function subnavFor(
  section: AppSection | undefined,
): { readonly label: string; readonly items: readonly SectionSubnavItem[] } | undefined {
  if (section === "kumo") return { label: "Kumo", items: kumoSectionNavigation };
  if (section === "admin") return { label: "Admin", items: adminSectionNavigation };
  return undefined;
}
