import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PatternEntry } from "../src/patterns/registry.ts";
import {
  SITE_ORIGIN,
  SOURCE_REPOSITORY,
  pageUrl,
  sourceUrl,
  type ReleaseInfo,
} from "../src/patterns/release-links.ts";

/** The generated files, by the path the site serves them at. */
export type SiteFiles = Readonly<Record<string, string>>;

/** The content type each generated file is served with. */
export const SITE_FILE_TYPES: Readonly<Record<string, string>> = {
  "llms.txt": "text/plain; charset=utf-8",
  "patterns.json": "application/json; charset=utf-8",
  "version.json": "application/json; charset=utf-8",
};

/** `/version.json`: which release this is. */
export function renderVersionJson(info: ReleaseInfo): string {
  return `${JSON.stringify({ release: info.release, tag: info.tag, commit: info.commit }, null, 2)}\n`;
}

/** `/patterns.json`: every pattern, its examples with their code, and source links pinned to the release tag. */
export function renderPatternsJson(
  info: ReleaseInfo,
  patterns: readonly PatternEntry[],
  repoRoot: string,
): string {
  const read = (path: string) => readFileSync(join(repoRoot, path), "utf8");
  const body = {
    release: info.release,
    tag: info.tag,
    baselineRules: sourceUrl(info.tag, "docs/baseline.md"),
    patterns: patterns.map((pattern) => ({
      id: pattern.id,
      title: pattern.title,
      summary: pattern.summary,
      path: pattern.route,
      url: pageUrl(pattern.route),
      source: pattern.sources.map((path) => ({ path, url: sourceUrl(info.tag, path) })),
      do: {
        caption: pattern.do.caption,
        path: pattern.do.file,
        url: sourceUrl(info.tag, pattern.do.file),
        code: read(pattern.do.file),
      },
      dont: {
        caption: pattern.dont.caption,
        rule: pattern.dont.rule,
        says: pattern.dont.says,
        path: pattern.dont.file,
        url: sourceUrl(info.tag, pattern.dont.file),
        code: read(pattern.dont.file),
      },
    })),
  };
  return `${JSON.stringify(body, null, 2)}\n`;
}

/** `/llms.txt`: the site for a language model, in the llms.txt layout (a title, a summary, linked sections). */
export function renderLlmsTxt(info: ReleaseInfo, patterns: readonly PatternEntry[]): string {
  const lines = [
    "# secretcity dev kit reference",
    "",
    `> Every pattern the secretcity dev kit draws, on sample data, with a correct and a wrong example for each and the baseline rule the wrong one breaks. This is release ${info.release} (tag ${info.tag}); the source links below are pinned to that tag.`,
    "",
    "## Patterns",
    "",
    ...patterns.map(
      (pattern) =>
        `- [${pattern.title}](${pageUrl(pattern.route)}): ${pattern.summary} Breaks ${pattern.dont.rule} when done wrong. Source: ${sourceUrl(info.tag, pattern.sources[pattern.sources.length - 1] ?? pattern.routeFile)}`,
    ),
    "",
    "## Machine-readable files",
    "",
    `- [patterns.json](${SITE_ORIGIN}/patterns.json): every pattern with its do and don't code, its rule and its pinned source links.`,
    `- [version.json](${SITE_ORIGIN}/version.json): the release, its tag and the commit this site was built from.`,
    "",
    "## Rules and design system",
    "",
    `- [The baseline](${sourceUrl(info.tag, "docs/baseline.md")}): every BL rule an app keeps.`,
    `- [The design system](${sourceUrl(info.tag, "docs/design-system.md")}): tokens, type, colour and components.`,
    `- [The kit](${SOURCE_REPOSITORY}/tree/${info.tag}): the repository at this release.`,
    "",
  ];
  return lines.join("\n");
}

/** Every generated file for one release. */
export function renderSiteFiles(
  info: ReleaseInfo,
  patterns: readonly PatternEntry[],
  repoRoot: string,
): SiteFiles {
  return {
    "llms.txt": renderLlmsTxt(info, patterns),
    "patterns.json": renderPatternsJson(info, patterns, repoRoot),
    "version.json": renderVersionJson(info),
  };
}
