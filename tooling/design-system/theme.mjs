// The theme seam. A theme is one folder, packages/ui/themes/<id>/, and service.yaml `brand.theme`
// names the one an app uses (default `secretcity`). Adding a theme is adding a folder: no file
// outside it changes, apart from the outputs the generators write.
//
//   packages/ui/themes/<id>/
//     tokens.json   required: colours, type and spacing (the token source)
//     theme.css     optional: rules the theme adds after the kit's Kumo mapping, scoped to
//                   [data-theme="secretcity"] and written only with design-system variables
//     brand.mjs     optional: how the tile and the app icons are drawn (tooling/brand)
//     marks/        optional: the theme's own mark files, placed unaltered
//     README.md     required: what the theme is, its design rules beyond the kit's, who owns its marks
//
// `data-theme="secretcity"` stays the technical id of the kit's preset whichever theme fills it;
// `kumo` remains the unthemed preset.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { withReadingRoles } from "../../packages/ui/src/theme-files.ts";
import { parseDocument } from "yaml";

export const root = new URL("../../", import.meta.url);
export const themesRoot = new URL("packages/ui/themes/", root);
export const DEFAULT_THEME = "secretcity";
export const THEME_ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

/** The theme service.yaml `brand.theme` selects, or the default. */
export function readThemeId(source = readFileSync(new URL("service.yaml", root), "utf8")) {
  const theme = parseDocument(source, { uniqueKeys: true }).toJS()?.brand?.theme;
  if (theme === undefined) return DEFAULT_THEME;
  if (typeof theme !== "string" || !THEME_ID.test(theme)) {
    throw new Error("service.yaml brand.theme must be a lowercase kebab-case theme id.");
  }
  return theme;
}

/** The folder of one theme. */
export const themeDir = (id, base = themesRoot) => new URL(`${id}/`, base);

/** Every theme folder present (a folder with a tokens.json). */
export function themeIds(base = themesRoot) {
  return readdirSync(base, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(new URL(`${entry.name}/tokens.json`, base)),
    )
    .map((entry) => entry.name)
    .sort();
}

/** Reads one theme: its id, tokens, extension stylesheet and folder. Fails when it is missing. */
export function readTheme(id, base = themesRoot) {
  const dir = themeDir(id, base);
  const tokensUrl = new URL("tokens.json", dir);
  if (!existsSync(tokensUrl)) {
    const known = existsSync(base) ? themeIds(base).join(", ") : "none";
    throw new Error(
      `Theme "${id}" has no ${relative(tokensUrl)}. Themes present: ${known}. Set service.yaml brand.theme to one of them.`,
    );
  }
  const cssUrl = new URL("theme.css", dir);
  return {
    id,
    dir,
    tokensPath: fileURLToPath(tokensUrl),
    tokens: withReadingRoles(JSON.parse(readFileSync(tokensUrl, "utf8"))),
    css: existsSync(cssUrl) ? readFileSync(cssUrl, "utf8") : "",
    brandModule: existsSync(new URL("brand.mjs", dir)) ? new URL("brand.mjs", dir) : undefined,
  };
}

/** A path relative to the repository root, for messages and generated headers. */
export const relative = (url) =>
  fileURLToPath(url).slice(fileURLToPath(root).length).split("\\").join("/");
