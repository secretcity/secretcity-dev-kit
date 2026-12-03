import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { rawSourceLoader } from "./raw-sources.ts";
import { PATTERNS } from "./registry.ts";
import { REPOSITORY_ROOT } from "./repository-root.ts";

const ROUTES_DIRECTORY = join(REPOSITORY_ROOT, "apps", "reference", "src", "routes");
const ROUTE_TREE = readFileSync(
  join(REPOSITORY_ROOT, "apps", "reference", "src", "routeTree.gen.ts"),
  "utf8",
);

/** `/patterns/` and `/patterns` are one route. */
function withoutTrailingSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/$/, "") : path;
}

/** Route files that name a pattern: `pattern: "<id>"` in their page meta. */
function routesNamingAPattern(): { file: string; route: string; pattern: string }[] {
  const found = [];
  for (const name of readdirSync(ROUTES_DIRECTORY).filter((entry) => entry.endsWith(".tsx"))) {
    const text = readFileSync(join(ROUTES_DIRECTORY, name), "utf8");
    const pattern = /^\s*pattern:\s*"([^"]+)"/m.exec(text)?.[1];
    const route = /createFileRoute\("([^"]+)"\)/.exec(text)?.[1];
    if (pattern !== undefined && route !== undefined) {
      found.push({ file: `apps/reference/src/routes/${name}`, route, pattern });
    }
  }
  return found;
}

describe("the pattern registry and the route tree", () => {
  test("ids and routes are unique", () => {
    expect(new Set(PATTERNS.map((pattern) => pattern.id)).size).toBe(PATTERNS.length);
    expect(new Set(PATTERNS.map((pattern) => pattern.route)).size).toBe(PATTERNS.length);
  });

  test("every pattern is a route in the generated tree, and its route file names it", () => {
    for (const pattern of PATTERNS) {
      const fullPath = pattern.route;
      expect(
        ROUTE_TREE.includes(`'${fullPath}'`) || ROUTE_TREE.includes(`'${fullPath}/'`),
        `${pattern.route} is not in routeTree.gen.ts`,
      ).toBe(true);
      const routeText = readFileSync(join(REPOSITORY_ROOT, pattern.routeFile), "utf8");
      const declared = /createFileRoute\("([^"]+)"\)/.exec(routeText)?.[1];
      expect(declared && withoutTrailingSlash(declared), `${pattern.routeFile} route`).toBe(
        pattern.route,
      );
      expect(routeText, `${pattern.routeFile} must declare pattern: "${pattern.id}"`).toMatch(
        new RegExp(`pattern:\\s*"${pattern.id}"`),
      );
    }
  });

  test("every route that names a pattern is in the registry", () => {
    const registered = new Map(PATTERNS.map((pattern) => [pattern.id, pattern]));
    for (const { file, route, pattern } of routesNamingAPattern()) {
      const entry = registered.get(pattern);
      expect(
        entry,
        `${file} names pattern "${pattern}", which is not in the registry`,
      ).toBeDefined();
      expect(entry?.routeFile).toBe(file);
      expect(withoutTrailingSlash(route)).toBe(entry?.route);
    }
    expect(routesNamingAPattern().length).toBe(PATTERNS.length);
  });

  test("every file the registry names exists, and the site bundles it for the Code view", () => {
    for (const pattern of PATTERNS) {
      const files = [...pattern.sources, pattern.do.file, pattern.dont.file];
      expect(pattern.sources[0]).toBe(pattern.routeFile);
      for (const file of files) {
        expect(existsSync(join(REPOSITORY_ROOT, file)), `${file} is missing`).toBe(true);
        expect(rawSourceLoader(file), `${file} is not bundled by raw-sources.ts`).toBeDefined();
      }
    }
  });

  test("every example pair differs, and every don't names a baseline rule id", () => {
    for (const pattern of PATTERNS) {
      expect(pattern.do.file).not.toBe(pattern.dont.file);
      expect(pattern.dont.rule).toMatch(/^BL-\d{3}$/);
      expect(pattern.dont.says.length).toBeGreaterThan(10);
    }
  });
});
