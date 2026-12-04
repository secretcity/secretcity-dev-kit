import { describe, expect, test } from "vite-plus/test";
import { SKILLS } from "./kit-guide.ts";
import { markdownPathFor } from "./markdown-actions.tsx";
import { SECTION_TITLES, SITE_MAP } from "./site-map.ts";

/**
 * The Markdown editions in `public/` (what an agent reads) against the pages they describe. That the
 * repository paths they name exist is checked by `tooling/kit/generate-agent-docs.test.mjs`, which
 * needs the kit's whole tree.
 */
const EDITIONS: Record<string, string> = import.meta.glob("../../public/**/*.md", {
  eager: true,
  import: "default",
  query: "?raw",
});
const PAGE_SOURCES: Record<string, string> = import.meta.glob("../pages/*.tsx", {
  eager: true,
  import: "default",
  query: "?raw",
});

/** The edition paths present, as served: `/guides/colour.md`. */
const presentEditions = () => Object.keys(EDITIONS).map((key) => key.replace("../../public", ""));

function readEdition(path: string): string {
  const text = EDITIONS[`../../public${markdownPathFor(path)}`];
  if (text === undefined) throw new Error(`No edition at ${markdownPathFor(path)}.`);
  return text;
}

function parts(text: string): { frontMatter: string; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n+([\s\S]*)$/.exec(text);
  if (!match) throw new Error("An edition starts with front matter between --- lines.");
  return { frontMatter: match[1] ?? "", body: match[2] ?? "" };
}

function field(frontMatter: string, name: string): string | undefined {
  const raw = new RegExp(`^${name}: (.*)$`, "m").exec(frontMatter)?.[1];
  return raw?.startsWith('"') ? (JSON.parse(raw) as string) : raw;
}

function sources(frontMatter: string): string[] {
  const lines = frontMatter.split("\n");
  const start = lines.indexOf("source:");
  const found: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const item = /^ {2}- (.+)$/.exec(line);
    if (!item) break;
    found.push(item[1] ?? "");
  }
  return found;
}

/** The H2 headings of an edition, outside code fences. */
function h2Of(body: string): string[] {
  let fenced = false;
  const found: string[] = [];
  for (const line of body.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    else if (!fenced && line.startsWith("## ")) found.push(line.slice(3).trim());
  }
  return found;
}

const clean = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * A page's section headings, in source order. A pattern page's sections are its cards
 * (`PatternCard` and `ProfileSection` titles) and its plain `<h2>` headings; a guide's are the
 * `<h2 id="...">` headings of its article; Home's are its `Section` titles.
 */
function headingsOf(source: string, kind: "pattern" | "guide" | "home"): string[] {
  const found: [number, string][] = [];
  if (kind === "home") {
    for (const match of source.matchAll(/<Section\b[\s\S]*?\btitle="([^"]+)"/g)) {
      found.push([match.index, clean(match[1] ?? "")]);
    }
  } else if (kind === "pattern") {
    for (const match of source.matchAll(/<(?:PatternCard|ProfileSection)\b/g)) {
      const title = /\btitle="([^"]+)"/.exec(source.slice(match.index));
      if (title) found.push([match.index, clean(title[1] ?? "")]);
    }
    for (const match of source.matchAll(/<h2\b[^>]*>([^<{]+)<\/h2>/g)) {
      found.push([match.index, clean(match[1] ?? "")]);
    }
  } else {
    for (const match of source.matchAll(/<h2\b[^>]*\bid="[^"]+"[^>]*>([^<{]+)<\/h2>/g)) {
      found.push([match.index, clean(match[1] ?? "")]);
    }
  }
  return found.toSorted((a, b) => a[0] - b[0]).map(([, text]) => text.replace(/&rsquo;/g, "’"));
}

const page = (file: string): string => {
  const text = PAGE_SOURCES[`../pages/${file}`];
  if (text === undefined) throw new Error(`No page source ${file}.`);
  return text;
};

/** One function's source from the guides file, up to the next exported function. */
function guideFunction(name: string): string {
  const source = page("guides-pages.tsx");
  const start = source.indexOf(`export function ${name}`);
  const end = source.indexOf("\nexport function ", start + 10);
  return source.slice(start, end < 0 ? undefined : end);
}

const OUTLINES: Record<string, () => string[]> = {
  "/": () => headingsOf(page("home-page.tsx"), "home"),
  "/guides": () => headingsOf(guideFunction("GuidesPage"), "guide"),
  "/guides/data-display": () => headingsOf(guideFunction("GuideDataDisplayPage"), "guide"),
  "/guides/charts": () => headingsOf(guideFunction("GuideChoosingAChartPage"), "guide"),
  "/guides/colour": () => headingsOf(page("colour-page.tsx"), "guide"),
  "/patterns": () => headingsOf(page("patterns-overview-page.tsx"), "pattern"),
  "/patterns/charts": () => headingsOf(page("patterns-charts-page.tsx"), "pattern"),
  "/patterns/status": () => headingsOf(page("patterns-status-page.tsx"), "pattern"),
  "/patterns/tables": () => headingsOf(page("patterns-tables-page.tsx"), "pattern"),
  "/patterns/detail": () => headingsOf(page("patterns-detail-page.tsx"), "pattern"),
  "/patterns/flows": () => headingsOf(page("patterns-flows-page.tsx"), "pattern"),
  "/patterns/components": () => headingsOf(page("components-page.tsx"), "pattern"),
  "/patterns/shell": () => headingsOf(page("shell-page.tsx"), "pattern"),
  "/kumo": () =>
    ["structure", "navigation", "components", "metrics"].flatMap((name) =>
      headingsOf(page(`kumo-${name}-page.tsx`), "guide"),
    ),
};

// A deployed address, or an email address outside the example domains, has no place in a public edition.
const INTERNAL_HOSTNAME = /workers\.dev|\.cloudflare\.dev|@(?!example\.)[a-z0-9-]+\.[a-z]/i;

const WITH_EDITION = SITE_MAP.filter((entry) => entry.markdown);

test("every page with markdown: true has its edition, and every edition has a page", () => {
  const expected = WITH_EDITION.map((entry) => markdownPathFor(entry.path));
  expect(presentEditions().toSorted()).toEqual(expected.toSorted());
});

test("pages without markdown: true have no edition", () => {
  for (const entry of SITE_MAP.filter((candidate) => !candidate.markdown)) {
    expect(presentEditions(), entry.path).not.toContain(markdownPathFor(entry.path));
  }
});

test("the outline map covers every page with an edition", () => {
  expect(Object.keys(OUTLINES).toSorted()).toEqual(WITH_EDITION.map((e) => e.path).toSorted());
});

describe.each(WITH_EDITION.map((entry) => [entry.path, entry] as const))(
  "%s edition",
  (path, entry) => {
    const { frontMatter, body } = parts(readEdition(path));

    test("front matter names the page, its section, its sources and its skill", () => {
      expect(field(frontMatter, "title")).toBe(entry.title);
      expect(field(frontMatter, "description")).toBe(entry.description);
      expect(field(frontMatter, "path")).toBe(path);
      expect(field(frontMatter, "section")).toBe(SECTION_TITLES[entry.section]);
      expect(SKILLS.map((skill) => skill.name)).toContain(field(frontMatter, "skill"));
      expect(sources(frontMatter).length).toBeGreaterThan(0);
    });

    test("it opens with the page's H1", () => {
      const heading = path === "/" ? "secretcity dev kit" : entry.title;
      expect(body.split("\n")[0]).toBe(`# ${heading}`);
    });

    test("its H2 headings are the page's own sections, in order", () => {
      expect(h2Of(body)).toEqual(OUTLINES[path]?.());
    });

    test("it names no internal hostname", () => {
      expect(readEdition(path)).not.toMatch(INTERNAL_HOSTNAME);
    });
  },
);
