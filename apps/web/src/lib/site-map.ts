/**
 * The site map: every built page, once. A route reads its title and description from here
 * (`pageFor`), and `navigation.ts` derives the rail, the top bar, the footer and the guides side
 * navigation from it, so a page has one label everywhere. A test fails when a route file and an
 * entry disagree.
 *
 * Plain data only: no React and no icons, so Node can import this file directly (the agent-docs
 * generator and the tests read it).
 */

/** The group a page belongs to; the footer has one column per group and the rail one per app group. */
export type SiteSection = "start" | "guides" | "patterns" | "blocks" | "account" | "admin";

/** `site` is `SiteFrame` (read top to bottom); `app` is `AppFrame` (rail, header, dock). */
export type SiteFrameKind = "site" | "app";

/** One built page. */
export interface SiteMapEntry {
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly section: SiteSection;
  readonly frame: SiteFrameKind;
  /** The place within its section, from 1. */
  readonly order: number;
  /** True when the page has a Markdown edition for agents. */
  readonly markdown: boolean;
}

/** The section names, in the order they are listed. */
export const SECTION_TITLES: Readonly<Record<SiteSection, string>> = {
  start: "Kit",
  guides: "Guides",
  patterns: "Patterns",
  blocks: "Building blocks",
  account: "Account",
  admin: "Administration",
};

export const SITE_MAP: readonly SiteMapEntry[] = [
  {
    path: "/",
    title: "Home",
    description:
      "What the kit is, the rules it never breaks, how to start, the skills and the pattern pages to copy.",
    section: "start",
    frame: "site",
    order: 1,
    markdown: true,
  },
  {
    path: "/guides",
    title: "Guides",
    description: "How to build a page with the kit, from the frame down to a single figure.",
    section: "guides",
    frame: "site",
    order: 1,
    markdown: true,
  },
  {
    path: "/guides/data-display",
    title: "Data display",
    description: "Show the summary first and keep the detail one step away.",
    section: "guides",
    frame: "site",
    order: 2,
    markdown: true,
  },
  {
    path: "/guides/charts",
    title: "Choosing a chart",
    description: "Start from the reader’s question, not from the data.",
    section: "guides",
    frame: "site",
    order: 3,
    markdown: true,
  },
  {
    path: "/guides/colour",
    title: "Colour",
    description:
      "Theme colours against the information palette: every token with its meaning, the scales, where each colour goes, and do and don't.",
    section: "guides",
    frame: "site",
    order: 4,
    markdown: true,
  },
  {
    path: "/patterns",
    title: "Overview",
    description:
      "Everything at a glance: what needs you, the overall state, six figures, the map, then the groups. Detail is one click or one hover away. The data is a neutral sample.",
    section: "patterns",
    frame: "app",
    order: 1,
    markdown: true,
  },
  {
    path: "/patterns/charts",
    title: "Charts",
    description:
      "One form per question. Single measures in the first data colour, categories in the order beside health, states in health colours.",
    section: "patterns",
    frame: "app",
    order: 2,
    markdown: true,
  },
  {
    path: "/patterns/status",
    title: "Status",
    description:
      "Line status: one row per thing, its state in a badge, its history in a strip; hourly states, activity, a timeline and a lifecycle.",
    section: "patterns",
    frame: "app",
    order: 3,
    markdown: true,
  },
  {
    path: "/patterns/tables",
    title: "Tables",
    description: "Tables: dense, sortable and calm. Colour only where a row needs a look.",
    section: "patterns",
    frame: "app",
    order: 4,
    markdown: true,
  },
  {
    path: "/patterns/detail",
    title: "Detail view",
    description:
      "One thing in depth: its state, figures, latency against target, the rollout, 90 days and its history.",
    section: "patterns",
    frame: "app",
    order: 5,
    markdown: true,
  },
  {
    path: "/patterns/flows",
    title: "Flows and map",
    description: "Where things are and how they move: a map for place, a pipeline for sequence.",
    section: "patterns",
    frame: "app",
    order: 6,
    markdown: true,
  },
  {
    path: "/patterns/components",
    title: "Components",
    description:
      "Every badge kind, the standard forms, a form with validation and the asset table, on neutral sample data.",
    section: "blocks",
    frame: "app",
    order: 1,
    markdown: true,
  },
  {
    path: "/patterns/shell",
    title: "Shell parts",
    description: "The shell parts no other page shows: avatars, callouts and the empty state.",
    section: "blocks",
    frame: "app",
    order: 2,
    markdown: true,
  },
  {
    path: "/kumo",
    title: "Kumo components",
    description:
      "Kumo in place, themed by the kit: structure, navigation, components, and graphics and metrics, and the regression check for an upgrade.",
    section: "blocks",
    frame: "app",
    order: 3,
    markdown: true,
  },
  {
    path: "/profile",
    title: "Your profile",
    description: "Who you are in this app, and your colour mode.",
    section: "account",
    frame: "app",
    order: 1,
    markdown: false,
  },
  {
    path: "/admin/users",
    title: "Users",
    description: "Who has signed in, and the role the access lists give them.",
    section: "admin",
    frame: "app",
    order: 1,
    markdown: false,
  },
  {
    path: "/admin/theme",
    title: "Theme",
    description: "Configure the app title, logo and theme.",
    section: "admin",
    frame: "app",
    order: 2,
    markdown: false,
  },
  {
    path: "/admin/assistant",
    title: "Assistant",
    description: "Turn the assistant panel on or off for everyone using this app.",
    section: "admin",
    frame: "app",
    order: 3,
    markdown: false,
  },
];

/** The entry for a built page; throws for a path the site map does not hold. */
export function pageFor(path: string): SiteMapEntry {
  const entry = SITE_MAP.find((candidate) => candidate.path === path);
  if (!entry) throw new Error(`The site map has no page at ${path}.`);
  return entry;
}

/** The pages of one section, in order. */
export function pagesIn(section: SiteSection): readonly SiteMapEntry[] {
  return SITE_MAP.filter((entry) => entry.section === section).toSorted(
    (a, b) => a.order - b.order,
  );
}

export const START_PAGES: readonly SiteMapEntry[] = pagesIn("start");
export const GUIDE_PAGES: readonly SiteMapEntry[] = pagesIn("guides");
export const PATTERN_PAGES: readonly SiteMapEntry[] = pagesIn("patterns");
export const BLOCK_PAGES: readonly SiteMapEntry[] = pagesIn("blocks");
export const ACCOUNT_PAGES: readonly SiteMapEntry[] = pagesIn("account");
export const ADMIN_PAGES: readonly SiteMapEntry[] = pagesIn("admin");
