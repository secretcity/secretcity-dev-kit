import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

const root = fileURLToPath(new URL("../../", import.meta.url));
const SITE = "https://kit.secretcity.dev";
const SOURCE_PREFIX = "https://github.com/secretcity/secretcity-dev-kit/blob/";
const DOCUMENTS = [
  "docs/ui-patterns.md",
  "skills/add-page/SKILL.md",
  "skills/use-pattern-pages/SKILL.md",
  "skills/ui-guidelines/SKILL.md",
];

// An app made from the kit does not carry the reference site (copier.yml leaves it out), so the
// checks that read the site's files run only where it is.
const inKit = existsSync(join(root, "apps/reference"));

const read = (path) => readFileSync(join(root, path), "utf8");

/** The route paths of the reference site, read from each route file's `createFileRoute("...")`. */
export function referenceRoutePaths() {
  const directory = join(root, "apps/reference/src/routes");
  const paths = new Set();
  for (const name of readdirSync(directory)) {
    const match = /createFileRoute\("([^"]*)"\)/.exec(readFileSync(join(directory, name), "utf8"));
    if (match) paths.add(match[1] === "/" ? "/" : match[1].replace(/\/$/, ""));
  }
  return paths;
}

/** Lists the site paths a text links to, without anchors, queries or a trailing slash. */
export function findSitePaths(text) {
  const found = new Set();
  const pattern = new RegExp(`${SITE.replaceAll(".", "\\.")}(/[^\\s)>\`"'#?]*)?`, "g");
  for (const [, raw = "/"] of text.matchAll(pattern)) {
    const path = raw.replace(/[.,;:]+$/, "");
    found.add(path === "/" ? "/" : path.replace(/\/$/, ""));
  }
  return [...found];
}

/** Lists the pinned source links of a text as `{ tag, file }`. */
export function findPinnedSources(text) {
  const pattern =
    /https:\/\/github\.com\/secretcity\/secretcity-dev-kit\/blob\/([^/\s)]+)\/([^\s)#]+)/g;
  return [...text.matchAll(pattern)].map(([, tag, file]) => ({ tag, file }));
}

test.skipIf(!inKit)("every kit.secretcity.dev link has a route in the reference site", () => {
  const routes = referenceRoutePaths();
  for (const path of DOCUMENTS) {
    const missing = findSitePaths(read(path)).filter((site) => !routes.has(site));
    expect(missing, `${path}: site links with no route in apps/reference`).toEqual([]);
  }
});

test.skipIf(!inKit)(
  "every pinned source link names a file that exists and the one release tag",
  () => {
    const releaseTag = /^Release tag: `(v\d+\.\d+\.\d+)`/m.exec(read("docs/ui-patterns.md"))?.[1];
    expect(releaseTag, "docs/ui-patterns.md states `Release tag: vX.Y.Z`").toBeDefined();
    expect(releaseTag).toBe("v" + JSON.parse(read("package.json")).version);
    expect(read("packages/create-app/src/build-app.ts")).toContain(
      "/blob/" + releaseTag + "/docs/ui-patterns.md",
    );
    for (const path of DOCUMENTS) {
      for (const { tag, file } of findPinnedSources(read(path))) {
        expect(tag, `${path}: ${file} is pinned to the wrong tag`).toBe(releaseTag);
        expect(existsSync(join(root, file)), `${path}: ${file} does not exist`).toBe(true);
      }
    }
  },
);

test("the doc has nine recipes, each with a site page and a pinned source", () => {
  const text = read("docs/ui-patterns.md");
  const recipes = text.split(/^## \d+\. /m).slice(1);
  expect(recipes).toHaveLength(9);
  for (const recipe of recipes) {
    expect(findSitePaths(recipe).length, recipe.split("\n")[0]).toBeGreaterThan(0);
    expect(findPinnedSources(recipe).length, recipe.split("\n")[0]).toBeGreaterThan(0);
  }
});

test("the pattern skills and the doc do not send an app to apps/reference paths", () => {
  for (const path of DOCUMENTS) {
    expect(read(path), path).not.toMatch(/`apps\/reference/);
  }
});

/** Lines that tell a reader to open, run, copy or read something in `apps/reference`. */
export function findReferenceInstructions(text) {
  return text
    .split("\n")
    .filter((line) => /\b(open|run|copy|read|look)\b[^\n]*`?apps\/reference/i.test(line));
}

test("no doc or skill tells an app to open or copy an apps/reference file", () => {
  const files = [
    "AGENTS.md",
    // docs/reference-site.md is the maintainers' page about the site, not an instruction to an app.
    ...readdirSync(join(root, "docs"))
      .filter((n) => n.endsWith(".md") && n !== "reference-site.md")
      .map((n) => `docs/${n}`),
    ...readdirSync(join(root, "skills")).map((n) => `skills/${n}/SKILL.md`),
  ];
  for (const path of files) {
    expect(findReferenceInstructions(read(path)), path).toEqual([]);
  }
  expect(findReferenceInstructions("Copy `apps/reference/src/x.tsx`.")).toHaveLength(1);
  expect(findReferenceInstructions("It stays in the kit: apps/reference.")).toHaveLength(0);
});

test("link extraction finds site paths and pinned sources", () => {
  const text = `${SITE}/patterns/charts. ${SITE}/ [x](${SOURCE_PREFIX}v1.0.0/apps/a.tsx)`;
  expect(findSitePaths(text)).toEqual(["/patterns/charts", "/"]);
  expect(findPinnedSources(text)).toEqual([{ tag: "v1.0.0", file: "apps/a.tsx" }]);
});
