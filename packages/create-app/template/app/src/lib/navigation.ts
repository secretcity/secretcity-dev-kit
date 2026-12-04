import { GearSix, House } from "@phosphor-icons/react";
import type { PrimaryNavGroup, SectionSubnavItem } from "@secretcity/ui";
import { appNavigation } from "../app/navigation.ts";
import type { AppSection } from "./page-meta.ts";

/**
 * The left rail's primary navigation in the app frame: labelled groups of icon links. This file is the
 * kit's: an app gives a page a top-level place in `appNavigation` (apps/web/src/app/navigation.ts),
 * which comes first here. docs/ui-patterns.md and https://kit.secretcity.dev show the patterns to build pages from.
 */
export const primaryNavigation: readonly PrimaryNavGroup[] = [
  ...appNavigation,
  {
    label: "Workspace",
    items: [{ href: "/", label: "Home", icon: House }],
  },
  {
    label: "Administration",
    items: [
      { href: "/admin", label: "Admin", icon: GearSix, activePrefix: "/admin", adminOnly: true },
    ],
  },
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
  if (section === "admin") return { label: "Admin", items: adminSectionNavigation };
  return undefined;
}
