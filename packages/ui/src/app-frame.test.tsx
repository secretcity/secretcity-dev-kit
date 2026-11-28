import { House, ShieldCheck } from "@phosphor-icons/react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { AppFrame, DOCK_OVERLAY_QUERY, type AppFrameProps } from "./app-frame.tsx";
import { AssetRef } from "./asset-ref.tsx";
import type { FrameSettings } from "./frame-settings.tsx";
import { NoticeBand } from "./notice-band.tsx";

const brand = { applicationTitle: "Example", family: "secretcity.dev" };
const settings: FrameSettings = { appId: "example", atlasUrl: "", dockOrigin: "" };

function draw(props: Partial<AppFrameProps> = {}) {
  return renderToStaticMarkup(
    <AppFrame brand={brand} currentPath="/" primaryNav={[]} settings={settings} {...props}>
      {props.children ?? <p>Content</p>}
    </AppFrame>,
  );
}

const tagWith = (markup: string, marker: string) =>
  new RegExp(`<[a-z]+ [^>]*${marker}[^>]*>`).exec(markup)?.[0] ?? "";

test("the frame is one grid of three columns and three rows that fills the viewport", () => {
  const markup = draw();
  const grid = tagWith(markup, "data-sidebar-wrapper");
  expect(grid).toContain("grid ");
  expect(grid).toContain("grid-cols-[auto_minmax(0,1fr)_auto]");
  expect(grid).toContain("grid-rows-[4rem_minmax(0,1fr)_4rem]");
  expect(grid).toContain("h-dvh");
  // Kumo's wrapper is a flex row by default; the frame's grid replaces it.
  expect(grid.split(/[\s"]/)).not.toContain("flex");
});

test("the left rail, the content and the dock are the three columns, in that order", () => {
  const markup = draw();
  const rail = tagWith(markup, 'aria-label="Primary"');
  expect(rail).toContain("col-start-1 row-span-3 row-start-1");
  expect(tagWith(markup, '<header|data-frame-row="header"[^>]*bg-chrome')).toBeDefined();
  expect(markup).toMatch(/<header class="col-start-2 row-start-1 [^"]*h-16[^"]*bg-chrome/);
  expect(markup).toMatch(/<div class="@container col-start-2 row-start-2 [^"]*overflow-y-auto/);
  expect(markup).toMatch(/<footer class="[^"]*h-16[^"]*bg-chrome[^"]*col-start-2 row-start-3"/);
  const dockWrapper = [...markup.matchAll(/<div [^>]*data-sidebar-wrapper[^>]*>/g)][1]?.[0] ?? "";
  expect(dockWrapper).toContain('data-side="right"');
  expect(dockWrapper).toContain("col-start-3 row-span-3 row-start-1");
  expect(markup.indexOf('aria-label="Primary"')).toBeLessThan(markup.indexOf("<header"));
  expect(markup.indexOf("</footer>")).toBeLessThan(markup.indexOf("data-frame-dock"));
});

test("the header row and the footer row are 64px in all three columns", () => {
  const markup = draw();
  const rows = [...markup.matchAll(/<[a-z]+ [^>]*data-frame-row="(header|footer)"[^>]*>/g)];
  // A header row and a footer row in each of the three columns.
  expect(rows.map((row) => row[1] ?? "").sort((a, b) => a.localeCompare(b))).toEqual([
    "footer",
    "footer",
    "footer",
    "header",
    "header",
    "header",
  ]);
  for (const [tag] of rows) expect(tag.split(/[\s"]/), tag).toContain("h-16");
});

test("the rails and the header and footer rows sit on chrome; the content sits on the page ground", () => {
  const markup = draw();
  const wrappers = [...markup.matchAll(/<div [^>]*data-sidebar-wrapper[^>]*>/g)].map((m) => m[0]);
  expect(wrappers).toHaveLength(2);
  for (const wrapper of wrappers) expect(wrapper).toContain("[--sidebar-bg:var(--chrome)]");
  expect(markup).toMatch(/<div class="@container col-start-2 row-start-2 [^"]*bg-bg/);
});

test("the frame has a skip link, grouped primary navigation and a main landmark held to the page width", () => {
  const markup = draw({
    currentPath: "/admin/users",
    isAdmin: true,
    pageTitle: "Users",
    primaryNav: [
      { label: "Workspace", items: [{ href: "/", label: "Overview", icon: House }] },
      {
        label: "Administration",
        items: [{ href: "/admin", label: "Admin", icon: ShieldCheck, activePrefix: "/admin" }],
      },
    ],
  });
  expect(markup).toContain('href="#main"');
  expect(markup).toContain("Workspace");
  expect(markup).toContain("Administration");
  expect(markup).toContain('<main class="mx-auto w-full max-w-page');
  expect(markup).toContain('id="main"');
  expect(markup).toMatch(
    /aria-current="page"[^>]*href="\/admin"|href="\/admin"[^>]*aria-current="page"/,
  );
});

test("the frame lists admin-only items only for an admin", () => {
  const primaryNav = [
    {
      label: "Administration",
      items: [{ href: "/admin", label: "Admin", icon: ShieldCheck, adminOnly: true }],
    },
  ];
  expect(draw({ primaryNav })).not.toContain('href="/admin"');
  expect(draw({ primaryNav, isAdmin: true })).toContain('href="/admin"');
});

test("the page title is the one h1, in the header row, with the user menu at its far end", () => {
  const markup = draw({
    pageTitle: "Holdings",
    subnav: <nav aria-label="Section pages">Sub</nav>,
    userMenu: <button type="button">Account</button>,
  });
  expect(markup.match(/<h1/g)).toHaveLength(1);
  const header = markup.slice(markup.indexOf("<header"), markup.indexOf("</header>"));
  expect(header).toMatch(/<h1[^>]*>Holdings<\/h1>/);
  expect(header.indexOf("Account")).toBeGreaterThan(header.indexOf("Open navigation"));
  // On a narrow screen the header row has a button at each end: navigation, then the dock.
  expect(header.indexOf('aria-label="Open Assistant"')).toBeGreaterThan(header.indexOf("Account"));
  expect(markup.indexOf("</header>")).toBeLessThan(markup.indexOf("Section pages"));
  expect(markup.indexOf("Section pages")).toBeLessThan(markup.indexOf("<main"));
});

test("a notice band sits under the header row and above the page", () => {
  const markup = draw({
    notice: <NoticeBand>Demo prices: market data is generated locally.</NoticeBand>,
  });
  expect(markup.indexOf("</header>")).toBeLessThan(markup.indexOf("Demo prices"));
  expect(markup.indexOf("Demo prices")).toBeLessThan(markup.indexOf("<main"));
});

test("the content footer is always there: one line, never wrapping, the lockup then the app's items", () => {
  const markup = draw({
    footerItems: [
      { key: "advice", content: <span>Not financial advice</span> },
      { key: "round", content: <span>Last round 15:58</span> },
    ],
  });
  const footer = markup.slice(markup.indexOf("<footer"), markup.indexOf("</footer>"));
  const tag = footer.slice(0, footer.indexOf(">"));
  expect(tag).toContain("whitespace-nowrap");
  expect(tag).toContain("overflow-hidden");
  expect(tag).not.toContain("flex-wrap");
  expect(footer).toContain("Example · secretcity.dev");
  expect(footer.indexOf("Example · secretcity.dev")).toBeLessThan(
    footer.indexOf('data-frame-footer-item="advice"'),
  );
  expect(footer.indexOf('data-frame-footer-item="advice"')).toBeLessThan(
    footer.indexOf('data-frame-footer-item="round"'),
  );
  // No page can drop it: the frame takes no prop that hides the footer.
  expect(draw()).toContain("<footer");
  expect(draw({ brand: { applicationTitle: "Solo" } })).toMatch(/<span class="[^"]*">Solo<\/span>/);
});

test("the frame draws the brand and primary links through renderLink, keeping href and aria-current", () => {
  const markup = draw({
    currentPath: "/admin",
    primaryNav: [{ href: "/admin", label: "Admin" }],
    renderLink: (props) => <a data-router-link="" {...props} />,
  });
  expect(markup.match(/data-router-link/g)).toHaveLength(2);
  expect(markup).toMatch(/data-router-link="" aria-current="page"[^>]*href="\/admin"/);
});

test("the dock ships closed, and with no origin configured the frame renders no iframe", () => {
  const markup = draw();
  expect(markup).not.toContain("<iframe");
  const dock = tagWith(markup, "data-frame-dock=");
  expect(dock).toContain('data-state="collapsed"');
  expect(dock).toContain('data-side="right"');
  expect(markup).toContain('aria-label="Open Assistant" class="flex size-8.5');
  // Even with an origin, a dock that has not been opened loads nothing from it.
  const configured = draw({ settings: { ...settings, dockOrigin: "https://os.example.test" } });
  expect(configured).not.toContain("<iframe");
  expect(configured).not.toContain("os.example.test");
});

test("with the assistant off, the frame draws no panel, no rail and no header button", () => {
  const markup = draw({
    assistantEnabled: false,
    settings: { ...settings, dockOrigin: "https://assistant.example.test" },
  });
  expect(markup).not.toContain("data-frame-dock");
  expect(markup).not.toContain("data-assistant-panel");
  expect(markup).not.toContain("Open Assistant");
  expect(markup).not.toContain("<iframe");
  expect(markup).not.toContain("assistant.example.test");
});

test("the assistant panel's title can be changed, and the old dockTitle still works", () => {
  expect(draw({ assistantTitle: "Helper" })).toContain('aria-label="Open Helper"');
  expect(draw({ dockTitle: "Helper" })).toContain('aria-label="Open Helper"');
});

test("with the dock closed nothing is inert and there is no scrim", () => {
  const markup = draw();
  // The one inert element is the footer's own measuring copy.
  expect(markup.match(/ inert=""/g)).toHaveLength(1);
  expect(markup).not.toMatch(/data-frame-row="[a-z]+"[^>]* inert=""/);
  expect(markup).not.toContain("data-frame-dock-scrim");
  expect(DOCK_OVERLAY_QUERY).toBe("(min-width: 768px) and (max-width: 1279px)");
});

test("the frame hands its settings to the standard forms inside it", () => {
  const markup = draw({
    settings: { ...settings, atlasUrl: "https://atlas.example.test" },
    children: <AssetRef entryId="node/paris-new" name="paris-new" vendor="cloudflare-d1" />,
  });
  expect(markup).toContain('href="https://atlas.example.test/entries/node%2Fparis-new"');
});
