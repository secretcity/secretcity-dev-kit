// Generates the app tile, favicons, PWA icons and web manifest from service.yaml `brand`.
//   node tooling/brand/generate-brand.mjs           write every asset
//   node tooling/brand/generate-brand.mjs --check   fail if the SVGs or manifest are stale
//
// The tile follows the design system: a square, unrounded tile with one lowercase letter in Inter
// ExtraBold and a red full stop. `mark-dark.svg` is the black tile for light surfaces,
// `mark-light.svg` the white tile for dark ones. The letters are drawn as outlines from the bundled
// font, so the result does not depend on fonts installed on the machine.
//
// That letter tile is the default. A theme (packages/ui/themes/<brand.theme>/) may draw its own by
// shipping a `brand.mjs` whose default export has any of:
//   tile(context)  returns the tile SVG; context is { brand, tokens, variant: "dark" | "light",
//                  glyphSize, size, title, letterTile }, where letterTile(options) draws the default
//   icon(context)  returns the SVG the favicons and app icons are drawn from (default: the dark tile).
//                  context.purpose says which: "favicon" (favicon.svg), "app" (the touch and PWA
//                  icons, which a phone fills behind), "maskable" (keep it in the central 80%) or
//                  "small" (the 16 to 48 pixel favicons), so a theme can draw each differently
//   manifest       { theme_color, background_color } for site.webmanifest (default: black)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import * as fontkit from "fontkit";
import { decompress } from "wawoff2";
import { parseDocument } from "yaml";
import { readTheme, readThemeId } from "../design-system/theme.mjs";

const root = new URL("../../", import.meta.url);
const fontPath = new URL("packages/ui/assets/fonts/Inter-Variable.woff2", root);

const TILE = 64;
const BRAND_RED = "#eb0a00";
const INK = { black: "#000000", white: "#ffffff" };

/** The footer credit when service.yaml `brand.credit` is left out; `false` hides it. */
export const DEFAULT_CREDIT = {
  label: "Built with the secretcity dev kit",
  href: "https://github.com/secretcity/secretcity-dev-kit",
};

/** Reads and validates the `brand` block of service.yaml. */
export function readBrand(source = readFileSync(new URL("service.yaml", root), "utf8")) {
  const manifest = parseDocument(source, { uniqueKeys: true }).toJS();
  const brand = manifest?.brand;
  if (!brand || typeof brand.name !== "string" || brand.name.trim() === "") {
    throw new Error("service.yaml brand.name must be the app's display name.");
  }
  if (typeof brand.tile !== "string" || !/^[a-z]$/.test(brand.tile)) {
    throw new Error("service.yaml brand.tile must be one lowercase letter a-z.");
  }
  if (
    brand.family !== undefined &&
    (typeof brand.family !== "string" || brand.family.trim() === "")
  ) {
    throw new Error(
      "service.yaml brand.family, when set, must be the family name shown under the app name.",
    );
  }
  const credit = brand.credit ?? DEFAULT_CREDIT;
  if (
    credit !== false &&
    (typeof credit?.label !== "string" ||
      credit.label.trim() === "" ||
      typeof credit?.href !== "string" ||
      !/^https:\/\/[^\s"<>]+$/.test(credit.href))
  ) {
    throw new Error(
      "service.yaml brand.credit, when set, must be false or { label, href } with an https address.",
    );
  }
  return {
    name: brand.name.trim(),
    tile: brand.tile,
    family: brand.family?.trim() ?? "",
    theme: readThemeId(source),
    credit: credit === false ? false : { label: credit.label.trim(), href: credit.href },
  };
}

/** Loads the theme's brand hooks; a theme without brand.mjs uses the letter tile. */
export async function loadBrandTheme(themeId) {
  const theme = readTheme(themeId);
  const hooks = theme.brandModule ? (await import(theme.brandModule.href)).default : {};
  const label = typeof theme.tokens.label === "string" ? theme.tokens.label.trim() : "";
  if (label === "") throw new Error(`Theme "${theme.id}": tokens.json needs a "label", its name.`);
  return { id: theme.id, label, tokens: theme.tokens, hooks: hooks ?? {} };
}

/** Lays out `<letter>.` from Inter at weight 800 and returns its outline paths and bounds. */
export async function tileGlyphs(letter) {
  const trueType = Buffer.from(await decompress(readFileSync(fontPath)));
  const font = fontkit.create(trueType).getVariation({ wght: 800, opsz: 32 });
  const run = font.layout(`${letter}.`);
  let penX = 0;
  const glyphs = run.glyphs.map((glyph, index) => {
    const position = run.positions[index];
    const placed = { glyph, x: penX + position.xOffset, y: position.yOffset };
    penX += position.xAdvance;
    return placed;
  });
  const boxes = glyphs.map(({ glyph, x, y }) => {
    const box = glyph.path.bbox;
    return { minX: box.minX + x, maxX: box.maxX + x, minY: box.minY + y, maxY: box.maxY + y };
  });
  const bounds = {
    minX: Math.min(...boxes.map((b) => b.minX)),
    maxX: Math.max(...boxes.map((b) => b.maxX)),
    minY: Math.min(...boxes.map((b) => b.minY)),
    maxY: Math.max(...boxes.map((b) => b.maxY)),
  };
  return {
    letter: { path: glyphs[0].glyph.path.toSVG(), x: glyphs[0].x, y: glyphs[0].y },
    stop: { path: glyphs[1].glyph.path.toSVG(), x: glyphs[1].x, y: glyphs[1].y },
    bounds,
  };
}

const round = (value) => Math.round(value * 1000) / 1000;

// Width of "s." in Inter ExtraBold font units. Every letter is set at the size that makes "s." span
// `glyphSize` of the tile, so all app tiles share one type size, like the secretcity.dev `s.` mark.
const REFERENCE_WIDTH = 1506;

/**
 * Returns the tile as an SVG document. `glyphSize` is the width of a reference "s." as a fraction of
 * the tile: 0.56 matches the secretcity.dev mark; small favicons enlarge it. Wide letters are scaled
 * down to keep inside 80% of the tile.
 */
export function tileSvg(glyphs, { tile, glyphSize = 0.56, size = TILE, title }) {
  const { bounds } = glyphs;
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  const scale = Math.min(
    (glyphSize * TILE) / REFERENCE_WIDTH,
    (0.8 * TILE) / Math.max(width, height),
  );
  // Font units are y-up; flip them and centre the glyph box on the tile.
  const offsetX = TILE / 2 - (bounds.minX + width / 2) * scale;
  const offsetY = TILE / 2 + (bounds.minY + height / 2) * scale;
  const letterFill = tile === INK.black ? INK.white : INK.black;
  const place = (part, fill) =>
    `<path fill="${fill}" transform="translate(${round(offsetX + part.x * scale)} ${round(offsetY - part.y * scale)}) scale(${round(scale)} ${round(-scale)})" d="${part.path}"/>`;
  const label = title
    ? ` role="img" aria-label="${title}"><title>${title}</title>`
    : ` aria-hidden="true">`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE} ${TILE}" width="${size}" height="${size}"${label}<rect width="${TILE}" height="${TILE}" fill="${tile}"/>${place(glyphs.letter, letterFill)}${place(glyphs.stop, BRAND_RED)}</svg>\n`;
}

/** Packs PNG images into a .ico container (PNG-compressed entries, supported since Windows Vista). */
export function icoFromPngs(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = 6 + images.length * 16;
  const entries = images.map(({ size, png }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += png.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map(({ png }) => png)]);
}

const escapeHtml = (value) =>
  value.replace(/[&<>"]/g, (character) => `&#${character.charCodeAt(0)};`);

/**
 * index.html with the page title set to the app name, and the description too while it still has
 * the default form `<name>, built on Cloudflare Workers.` (kit:init writes it); a description of
 * your own is kept.
 */
export function pageWithName(html, name) {
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(name)}</title>`)
    .replace(
      /(<meta\s+name="description"\s+content=")[^"]*, built on Cloudflare Workers\.(")/,
      `$1${escapeHtml(name)}, built on Cloudflare Workers.$2`,
    );
}

const png = (svg, size) =>
  Buffer.from(new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng());

/** Returns every generated asset as [relative path, contents, checked]. */
export async function renderBrandAssets(brand, theme) {
  const brandTheme = theme ?? (await loadBrandTheme(brand.theme ?? "secretcity"));
  const { hooks, tokens } = brandTheme;
  const glyphs = await tileGlyphs(brand.tile);
  const title = `${brand.name} logo`;
  const letterTile = ({ variant = "dark", glyphSize, size, title: label } = {}) =>
    tileSvg(glyphs, {
      tile: variant === "dark" ? INK.black : INK.white,
      glyphSize,
      size,
      title: label,
    });
  const drawTile = (options) =>
    hooks.tile ? hooks.tile({ brand, tokens, letterTile, ...options }) : letterTile(options);
  const drawIcon = (options) =>
    hooks.icon
      ? hooks.icon({ brand, tokens, letterTile, ...options })
      : drawTile({ variant: "dark", ...options });
  const markDark = drawTile({ variant: "dark", title });
  const markLight = drawTile({ variant: "light", title });
  const faviconSvg = drawIcon({ title, purpose: "favicon" });
  const appIconSvg = drawIcon({ title, purpose: "app" });
  const small = (size) => png(drawIcon({ glyphSize: 0.72, purpose: "small" }), size);
  const manifest = {
    name: brand.name,
    short_name: brand.name,
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    theme_color: hooks.manifest?.theme_color ?? "#000000",
    background_color: hooks.manifest?.background_color ?? "#000000",
    display: "standalone",
  };
  const brandModule = `// Generated from service.yaml \`brand\` by tooling/brand/generate-brand.mjs. Do not edit.

/** The app's display name, shown beside the tile in the app chrome. */
export const APP_NAME = ${JSON.stringify(brand.name)};

/** The app's tile letter. The tile is \`${brand.tile}.\`: this letter and the red full stop. */
export const APP_TILE = ${JSON.stringify(brand.tile)};

/** The family of apps this one belongs to, shown under the app name. Empty to hide the line. */
export const APP_FAMILY = ${JSON.stringify(brand.family)};

/** The name of the theme service.yaml \`brand.theme\` picks, for labels such as the admin theme switch. */
export const APP_THEME_LABEL = ${JSON.stringify(brandTheme.label ?? brandTheme.id)};

/** The footer credit (service.yaml \`brand.credit\`), or \`null\` when the app shows none. */
export const KIT_CREDIT: { label: string; href: string } | null = ${JSON.stringify(brand.credit === false ? null : (brand.credit ?? DEFAULT_CREDIT))};
`;
  const pub = (path) => `apps/web/public/${path}`;
  const page = (() => {
    try {
      return readFileSync(new URL("apps/web/index.html", root), "utf8");
    } catch {
      return undefined;
    }
  })();
  return [
    ...(page === undefined ? [] : [["apps/web/index.html", pageWithName(page, brand.name), true]]),
    ["apps/web/src/brand.ts", brandModule, true],
    [pub("brand/mark-dark.svg"), markDark, true],
    [pub("brand/mark-light.svg"), markLight, true],
    [pub("favicon.svg"), faviconSvg, true],
    [pub("site.webmanifest"), `${JSON.stringify(manifest, null, 2)}\n`, true],
    [pub("favicon-16.png"), small(16), false],
    [pub("favicon-32.png"), small(32), false],
    [pub("favicon-48.png"), small(48), false],
    [
      pub("favicon.ico"),
      icoFromPngs([16, 32, 48].map((size) => ({ size, png: small(size) }))),
      false,
    ],
    [pub("apple-touch-icon.png"), png(appIconSvg, 180), false],
    [pub("icon-192.png"), png(appIconSvg, 192), false],
    [pub("icon-512.png"), png(appIconSvg, 512), false],
    // Maskable icons keep the glyph inside the central 80% safe zone.
    [
      pub("icon-512-maskable.png"),
      png(drawIcon({ glyphSize: 0.44, purpose: "maskable" }), 512),
      false,
    ],
  ];
}

async function run() {
  const brand = readBrand();
  const assets = await renderBrandAssets(brand);
  if (process.argv.includes("--check")) {
    const stale = assets.filter(([path, contents, checked]) => {
      if (!checked) return false;
      try {
        return readFileSync(new URL(path, root), "utf8") !== contents;
      } catch {
        return true;
      }
    });
    if (stale.length > 0) {
      console.error(
        `Brand assets are stale for "${brand.tile}." (${stale.map(([path]) => path).join(", ")}). Run \`vp run brand:generate\` and commit the result.`,
      );
      process.exit(1);
    }
    console.log(`Brand assets match service.yaml (${brand.name}, tile "${brand.tile}.").`);
    return;
  }
  for (const [path, contents] of assets) writeFileSync(new URL(path, root), contents);
  console.log(`Wrote the "${brand.tile}." tile, favicons, icons and manifest for ${brand.name}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await run();
