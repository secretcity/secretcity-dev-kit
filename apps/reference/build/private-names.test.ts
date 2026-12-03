import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { PATTERNS } from "../src/patterns/registry.ts";
import { REPOSITORY_ROOT } from "../src/patterns/repository-root.ts";
import { renderSiteFiles } from "./site-files.ts";
import { FORBIDDEN_NAMES } from "./private-names.ts";

const REFERENCE = join(REPOSITORY_ROOT, "apps", "reference");
const SKIPPED_FOLDERS = new Set(["node_modules", "dist", ".cloudflare", ".vite"]);
const TEXT_FILE = /\.(?:tsx?|mjs|css|html|json|txt|md|svg|webmanifest)$/;
// The list of forbidden words and its test name them on purpose.
const OWN_FILES = new Set(["build/private-names.ts", "build/private-names.test.ts"]);

function* textFiles(folder: string): Generator<string> {
  for (const entry of readdirSync(folder)) {
    const path = join(folder, entry);
    if (statSync(path).isDirectory()) {
      if (!SKIPPED_FOLDERS.has(entry)) yield* textFiles(path);
    } else if (TEXT_FILE.test(entry)) {
      yield path;
    }
  }
}

/** Every text the public site can show: its sources, the pattern fixtures and the generated files. */
function publicTexts(): { where: string; text: string }[] {
  const texts = [];
  for (const path of textFiles(REFERENCE)) {
    const where = relative(REFERENCE, path);
    if (!OWN_FILES.has(where))
      texts.push({ where: `apps/reference/${where}`, text: readFileSync(path, "utf8") });
  }
  const fixtures = join(REPOSITORY_ROOT, "packages", "baseline-check", "fixtures", "patterns");
  for (const path of textFiles(fixtures)) {
    texts.push({ where: relative(REPOSITORY_ROOT, path), text: readFileSync(path, "utf8") });
  }
  const generated = renderSiteFiles(
    { release: "1.2.0", tag: "v1.2.0", commit: "c".repeat(40) },
    PATTERNS,
    REPOSITORY_ROOT,
  );
  for (const [name, text] of Object.entries(generated))
    texts.push({ where: `generated ${name}`, text });
  return texts;
}

describe("no private names on the public site", () => {
  const texts = publicTexts();

  test("the search covers the site's sources and the generated files", () => {
    expect(texts.length).toBeGreaterThan(40);
    expect(texts.some((entry) => entry.where === "generated patterns.json")).toBe(true);
  });

  for (const forbidden of FORBIDDEN_NAMES) {
    test(`none of: ${forbidden.why}`, () => {
      const hits = texts
        .flatMap(({ where, text }) =>
          text
            .split("\n")
            .flatMap((line, index) =>
              forbidden.pattern.test(line) ? [`${where}:${index + 1}`] : [],
            ),
        )
        .slice(0, 10);
      expect(hits).toEqual([]);
    });
  }

  test("the patterns catch what they are for", () => {
    const sample = (why: string) => FORBIDDEN_NAMES.find((entry) => entry.why === why)?.pattern;
    expect(sample("an email address that is not sample data")?.test("a.person@gmail.com")).toBe(
      true,
    );
    expect(sample("an email address that is not sample data")?.test("person@example.test")).toBe(
      false,
    );
    expect(sample("an internal hostname")?.test("db.corp.internal")).toBe(true);
    expect(sample("a private network address")?.test("http://192.168.1.20")).toBe(true);
    expect(sample("the private domain")?.test(["secretcity", ".", "tech"].join(""))).toBe(true);
    expect(sample("the private domain")?.test("secretcity.dev")).toBe(false);
  });
});
