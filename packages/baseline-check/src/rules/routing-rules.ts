import type { BaselineProject, StaticRule } from "../baseline-check-types.ts";
import { lineOfOffset } from "../jsonc-text.ts";
import { blankComments, finding } from "./rule-helpers.ts";

const ROUTER_PACKAGE = "@tanstack/react-router";
const ROUTER_PLUGIN_PACKAGE = "@tanstack/router-plugin";

/**
 * Reading the address bar or listening to history by hand is how a pathname switch starts. A
 * router hook's own state (`state.location.pathname`) is not: only the global location counts.
 */
const HAND_ROLLED_ROUTING =
  /(?<![\w$.])location\.pathname\b|\b(?:window|document|globalThis|self)\.location\.pathname\b|addEventListener\(\s*["']popstate["']/g;

/** The app's dependency names from its package.json, or undefined when it cannot be read. */
function appDependencies(project: BaselineProject): ReadonlySet<string> | undefined {
  const text = project.readFile(project.relativePath(`${project.appDir}/package.json`));
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object") return undefined;
    const names = new Set<string>();
    for (const key of ["dependencies", "devDependencies"] as const) {
      const group = (parsed as Record<string, unknown>)[key];
      if (group !== null && typeof group === "object") {
        for (const name of Object.keys(group)) names.add(name);
      }
    }
    return names;
  } catch {
    return undefined;
  }
}

/**
 * BL-407: web apps route with TanStack Router. Static heuristic: the dependency is declared, the
 * Vite config loads the router plugin (file-based routes), some source creates the router, and no
 * source reads `location.pathname` or listens to `popstate` (a hand-rolled pathname switch).
 * A warning in 0.5.0; an error from 0.6.0.
 */
const tanstackRouter: StaticRule = {
  id: "BL-407",
  title:
    "Web apps route with TanStack Router (file-based routes), not a hand-written pathname switch",
  check(project) {
    if (project.kind !== "web") return [];
    const found = [];
    const packageJson = project.relativePath(`${project.appDir}/package.json`);
    const dependencies = appDependencies(project);
    if (!dependencies?.has(ROUTER_PACKAGE)) {
      found.push(
        finding(
          "BL-407",
          "warn",
          packageJson,
          `${ROUTER_PACKAGE} is not a dependency of the app.`,
          `Add "${ROUTER_PACKAGE}": "catalog:" and move the pages to file routes (skills/align-app, "Move to TanStack Router").`,
        ),
      );
    }
    const viteConfigPath = project.relativePath(`${project.appDir}/vite.config.ts`);
    const viteConfig = project.readFile(viteConfigPath) ?? "";
    if (!viteConfig.includes(`${ROUTER_PLUGIN_PACKAGE}/vite`)) {
      found.push(
        finding(
          "BL-407",
          "warn",
          viteConfigPath,
          "The Vite config does not load the TanStack Router plugin.",
          `Add \`tanstackRouter({ target: "react", autoCodeSplitting: true })\` from "${ROUTER_PLUGIN_PACKAGE}/vite" before the React plugin, with ${ROUTER_PLUGIN_PACKAGE} as a devDependency.`,
        ),
      );
    }
    const createsRouter = project.uiFiles.some((file) =>
      /\bcreateRouter\s*\(/.test(blankComments(file.text)),
    );
    if (dependencies?.has(ROUTER_PACKAGE) && !createsRouter) {
      found.push(
        finding(
          "BL-407",
          "warn",
          project.relativePath(`${project.appDir}/src`),
          "The dependency is declared but no source calls createRouter.",
          "Create the router in src/router.tsx from the generated route tree and render it with RouterProvider.",
        ),
      );
    }
    for (const file of project.uiFiles) {
      for (const match of blankComments(file.text).matchAll(HAND_ROLLED_ROUTING)) {
        found.push(
          finding(
            "BL-407",
            "warn",
            file.path,
            "Reads the address by hand (location.pathname or popstate): a hand-rolled router.",
            "Declare the page as a file route under src/routes and read the location with the router's hooks.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }
    return found;
  },
};

export const routingRules: readonly StaticRule[] = [tanstackRouter];
