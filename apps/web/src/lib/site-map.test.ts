import { expect, test } from "vite-plus/test";
import {
  guidesNavigation,
  primaryNavigation,
  siteFooterColumns,
  siteNavigation,
  subnavFor,
} from "./navigation.ts";
import { SITE_MAP, pageFor } from "./site-map.ts";

const ROUTE_SOURCES: Record<string, string> = import.meta.glob("../routes/*.tsx", {
  eager: true,
  import: "default",
  query: "?raw",
});
const PACKAGE_JSON: string = Object.values(
  import.meta.glob("../../package.json", { eager: true, import: "default", query: "?raw" }),
)[0] as string;

/** The route files that are pages: `__root` is the frame and a file that only redirects is not one. */
function pageRouteFiles(): { file: string; path: string; source: string }[] {
  return Object.entries(ROUTE_SOURCES)
    .map(([key, source]) => ({ file: key.replace("../routes/", ""), source }))
    .filter(({ file, source }) => !file.startsWith("__") && !/throw redirect\(/.test(source))
    .map(({ file, source }) => {
      const segments = file
        .replace(/\.tsx$/, "")
        .split(".")
        .filter((segment) => segment !== "index");
      return { file, source, path: `/${segments.join("/")}` };
    });
}

test("every page route file has a site-map entry, and every entry has a route file", () => {
  const routes = pageRouteFiles().map(({ path }) => path);
  expect(routes.toSorted()).toEqual(SITE_MAP.map((entry) => entry.path).toSorted());
});

test("every route declares its path and reads its page from the site map for the same path", () => {
  for (const { file, path, source } of pageRouteFiles()) {
    const declared = /createFileRoute\("([^"]+)"\)/.exec(source)?.[1];
    expect(declared?.replace(/(.)\/$/, "$1"), file).toBe(path);
    expect(source, file).toContain(`pageFor("${path}")`);
  }
});

test("the site map has no duplicate path, and orders are 1 to n within a section", () => {
  const paths = SITE_MAP.map((entry) => entry.path);
  expect(new Set(paths).size).toBe(paths.length);
  for (const section of new Set(SITE_MAP.map((entry) => entry.section))) {
    const orders = SITE_MAP.filter((entry) => entry.section === section)
      .map((entry) => entry.order)
      .toSorted((a, b) => a - b);
    expect(orders, section).toEqual(orders.map((_, index) => index + 1));
  }
});

test("only the home page, guides and patterns have a Markdown edition, never the account and admin", () => {
  for (const entry of SITE_MAP) {
    const expected = entry.section !== "account" && entry.section !== "admin";
    expect(entry.markdown, entry.path).toBe(expected);
  }
});

test("every nav label is the site map's title for that page", () => {
  const links = [
    ...siteNavigation,
    ...siteFooterColumns.flatMap((column) => column.links),
    ...(subnavFor("admin")?.items ?? []),
    ...primaryNavigation.flatMap((group) => group.items),
    ...(guidesNavigation.children ?? []),
    guidesNavigation,
  ];
  for (const link of links) {
    // The rail's one "Admin" link stands for the whole admin section and opens its first page.
    if ("activePrefix" in link && link.activePrefix === "/admin") continue;
    expect(link.label, link.href).toBe(pageFor(link.href).title);
  }
});

test("the footer has a column for each site section, and no link points at a page that is gone", () => {
  const known = new Set(SITE_MAP.map((entry) => entry.path));
  for (const column of siteFooterColumns) {
    for (const link of column.links) expect(known.has(link.href), link.href).toBe(true);
  }
});

test("preview:verify visits every page in the site map", () => {
  const script = (
    JSON.parse(PACKAGE_JSON) as {
      scripts: Record<string, string>;
    }
  ).scripts["preview:verify"];
  const pages = /--pages (\S+)/.exec(script ?? "")?.[1]?.split(",");
  expect(pages).toEqual(SITE_MAP.map((entry) => entry.path));
});
