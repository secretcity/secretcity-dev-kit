import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { PATTERNS } from "../src/patterns/registry.ts";
import { REPOSITORY_ROOT } from "../src/patterns/repository-root.ts";
import { SITE_ORIGIN, SOURCE_REPOSITORY, type ReleaseInfo } from "../src/patterns/release-links.ts";
import { readReleaseInfo, UNKNOWN_COMMIT } from "./release-info.ts";
import { renderSiteFiles } from "./site-files.ts";
import { siteFiles } from "./site-files-plugin.ts";

const INFO: ReleaseInfo = { release: "1.2.0", tag: "v1.2.0", commit: "a".repeat(40) };
const PINNED = `${SOURCE_REPOSITORY}/blob/v1.2.0/`;

describe("the release", () => {
  test("is the root package.json version, its tag and the commit Git reports", () => {
    const info = readReleaseInfo(REPOSITORY_ROOT, () => `${"b".repeat(40)}\n`);
    expect(info.release).toMatch(/^\d+\.\d+\.\d+$/);
    expect(info.tag).toBe(`v${info.release}`);
    expect(info.commit).toBe("b".repeat(40));
  });

  test("falls back to an unknown commit when Git is absent or says something else", () => {
    expect(
      readReleaseInfo(REPOSITORY_ROOT, () => {
        throw new Error("git: command not found");
      }).commit,
    ).toBe(UNKNOWN_COMMIT);
    expect(readReleaseInfo(REPOSITORY_ROOT, () => "fatal: not a git repository").commit).toBe(
      UNKNOWN_COMMIT,
    );
  });

  test("the real Git answer is a full commit or the fallback, never a failure", () => {
    expect(readReleaseInfo(REPOSITORY_ROOT).commit).toMatch(/^([0-9a-f]{40}|unknown)$/);
  });
});

describe("the generated site files", () => {
  const files = renderSiteFiles(INFO, PATTERNS, REPOSITORY_ROOT);

  test("version.json carries the release, the tag and the commit", () => {
    expect(JSON.parse(files["version.json"] ?? "")).toEqual({
      release: "1.2.0",
      tag: "v1.2.0",
      commit: "a".repeat(40),
    });
  });

  test("patterns.json lists every registered pattern with source links pinned to the tag", () => {
    const parsed = JSON.parse(files["patterns.json"] ?? "") as {
      release: string;
      tag: string;
      patterns: {
        id: string;
        url: string;
        source: { path: string; url: string }[];
        do: { path: string; url: string; code: string };
        dont: { path: string; url: string; code: string; rule: string };
      }[];
    };
    expect(parsed.tag).toBe("v1.2.0");
    expect(parsed.patterns.map((pattern) => pattern.id)).toEqual(PATTERNS.map((p) => p.id));
    for (const pattern of parsed.patterns) {
      const links = [
        ...pattern.source,
        { path: pattern.do.path, url: pattern.do.url },
        { path: pattern.dont.path, url: pattern.dont.url },
      ];
      for (const link of links) {
        expect(link.url).toBe(`${PINNED}${link.path}`);
        expect(existsSync(join(REPOSITORY_ROOT, link.path))).toBe(true);
      }
      expect(pattern.url.startsWith(`${SITE_ORIGIN}/`)).toBe(true);
      expect(pattern.do.code.length).toBeGreaterThan(0);
      expect(pattern.dont.code.length).toBeGreaterThan(0);
      expect(pattern.dont.rule).toMatch(/^BL-\d{3}$/);
    }
  });

  test("llms.txt starts with the title and a summary and links every pattern page", () => {
    const text = files["llms.txt"] ?? "";
    expect(text.startsWith("# secretcity dev kit reference\n\n> ")).toBe(true);
    for (const pattern of PATTERNS) {
      expect(text).toContain(`](${SITE_ORIGIN}${pattern.route})`);
      expect(text).toContain(pattern.dont.rule);
    }
    expect(text).toContain(`${SITE_ORIGIN}/patterns.json`);
    expect(text).toContain(`${SITE_ORIGIN}/version.json`);
    expect(text).toContain(`${SOURCE_REPOSITORY}/blob/v1.2.0/docs/baseline.md`);
    // Every link in the file is a full URL.
    expect(text).not.toMatch(/\]\((?!https:\/\/)/);
  });

  test("the build plugin emits exactly these three files", () => {
    const emitted: { fileName: string; source: string }[] = [];
    const plugin = siteFiles();
    const generate = plugin.generateBundle as unknown as (this: {
      emitFile(file: { type: "asset"; fileName: string; source: string }): void;
    }) => void;
    generate.call({ emitFile: (file) => emitted.push(file) });
    expect(emitted.map((file) => file.fileName).sort()).toEqual([
      "llms.txt",
      "patterns.json",
      "version.json",
    ]);
  });
});
