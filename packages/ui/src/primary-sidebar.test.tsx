import { House, ShieldCheck, Wallet } from "@phosphor-icons/react";
import { renderToStaticMarkup } from "react-dom/server";
import { Sidebar } from "@cloudflare/kumo/components/sidebar";
import { expect, test } from "vite-plus/test";
import {
  groupPrimaryNav,
  isCurrentPrimaryItem,
  PrimarySidebar,
  visiblePrimaryNav,
  type PrimaryNavGroup,
} from "./primary-sidebar.tsx";

const groups: readonly PrimaryNavGroup[] = [
  {
    label: "Portfolio",
    items: [
      { href: "/", label: "Overview", icon: House },
      { href: "/holdings", label: "Holdings", icon: Wallet, activePrefix: "/holdings" },
    ],
  },
  {
    label: "Administration",
    items: [{ href: "/admin", label: "Admin", icon: ShieldCheck, adminOnly: true }],
  },
];

test("a flat list of links becomes one unlabelled group", () => {
  const flat = [
    { href: "/", label: "Overview" },
    { href: "/admin", label: "Admin" },
  ];
  expect(groupPrimaryNav(flat)).toEqual([{ items: flat }]);
  expect(groupPrimaryNav(groups)).toEqual(groups);
  expect(groupPrimaryNav([])).toEqual([]);
});

test("admin-only items are hidden from non-admins, and a group left empty goes with them", () => {
  const forMember = visiblePrimaryNav(groups, false);
  expect(forMember.map((group) => group.label)).toEqual(["Portfolio"]);
  const forAdmin = visiblePrimaryNav(groups, true);
  expect(forAdmin.map((group) => group.label)).toEqual(["Portfolio", "Administration"]);
});

test("an item is current when its href equals the path or the path starts with its prefix", () => {
  const holdings = { href: "/holdings", label: "Holdings", activePrefix: "/holdings" };
  expect(isCurrentPrimaryItem(holdings, "/holdings")).toBe(true);
  expect(isCurrentPrimaryItem(holdings, "/holdings/42")).toBe(true);
  expect(isCurrentPrimaryItem(holdings, "/activities")).toBe(false);
  expect(isCurrentPrimaryItem({ href: "/", label: "Overview" }, "/holdings")).toBe(false);
});

test("the sidebar draws the brand, group labels, icon links and marks the current page", () => {
  const markup = renderToStaticMarkup(
    <Sidebar.Provider collapsible="icon" defaultOpen peekable variant="sidebar">
      <PrimarySidebar
        brand={{ applicationTitle: "Finance", family: "secretcity.dev" }}
        currentPath="/holdings/42"
        groups={groups}
      />
    </Sidebar.Provider>,
  );
  expect(markup).toContain('aria-label="Primary"');
  expect(markup).toContain('aria-label="Finance home"');
  expect(markup).toContain("secretcity.dev");
  expect(markup).toContain("Portfolio");
  expect(markup).toContain("Administration");
  expect(markup).toContain("<svg");
  expect(markup).toMatch(
    /aria-current="page"[^>]*href="\/holdings"|href="\/holdings"[^>]*aria-current="page"/,
  );
  expect(markup).not.toMatch(/aria-current="page"[^>]*href="\/"[^>]*>/);
  expect(markup).toContain('aria-label="Expand or collapse navigation"');
});
