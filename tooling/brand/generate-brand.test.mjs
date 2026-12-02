import { expect, test } from "vite-plus/test";
import {
  icoFromPngs,
  loadBrandTheme,
  pageWithName,
  readBrand,
  renderBrandAssets,
  tileGlyphs,
  tileSvg,
} from "./generate-brand.mjs";

test("the brand block needs a display name and one lowercase tile letter", () => {
  expect(readBrand("brand:\n  name: Chores\n  tile: c\n")).toEqual({
    name: "Chores",
    tile: "c",
    family: "",
    theme: "secretcity",
    credit: {
      label: "Built with the secretcity dev kit",
      href: "https://github.com/secretcity/secretcity-dev-kit",
    },
  });
  expect(readBrand("brand:\n  name: Chores\n  tile: c\n  credit: false\n").credit).toBe(false);
  expect(() =>
    readBrand("brand:\n  name: Chores\n  tile: c\n  credit: { label: Hi, href: http://x }\n"),
  ).toThrow(/https/);
  expect(readBrand("brand:\n  name: Chores\n  tile: c\n  theme: acme\n").theme).toBe("acme");
  expect(() => readBrand("brand:\n  name: Chores\n  tile: C\n")).toThrow(/one lowercase letter/);
  expect(() => readBrand("brand:\n  tile: c\n")).toThrow(/display name/);
});

test("the tile is square, unrounded, and its full stop is the brand red", async () => {
  const svg = tileSvg(await tileGlyphs("f"), { tile: "#000000", title: "Finance logo" });
  expect(svg).toContain('<rect width="64" height="64" fill="#000000"/>');
  expect(svg).not.toContain("rx=");
  expect(svg).toContain('<path fill="#ffffff"');
  expect(svg).toContain('<path fill="#eb0a00"');
  expect(svg).toContain("<title>Finance logo</title>");
});

test("the white tile carries a black letter", async () => {
  const svg = tileSvg(await tileGlyphs("f"), { tile: "#ffffff" });
  expect(svg).toContain('<path fill="#000000"');
  expect(svg).toContain('aria-hidden="true"');
});

test("the .ico container lists each PNG with its size and offset", () => {
  const ico = icoFromPngs([
    { size: 16, png: Buffer.from([1, 2, 3]) },
    { size: 32, png: Buffer.from([4, 5]) },
  ]);
  expect(ico.readUInt16LE(4)).toBe(2);
  expect(ico.readUInt8(6)).toBe(16);
  expect(ico.readUInt32LE(6 + 12)).toBe(6 + 2 * 16);
  expect(ico.readUInt32LE(6 + 16 + 12)).toBe(6 + 2 * 16 + 3);
});

test("a theme's brand hooks draw the tile, the icons and the manifest colours", async () => {
  const kit = await loadBrandTheme("secretcity");
  expect(kit.hooks).toEqual({});
  const brand = { name: "Chores", tile: "c", family: "", theme: "acme" };
  const hooks = {
    tile: ({ variant, title }) => `<svg data-variant="${variant}" aria-label="${title}"/>`,
    icon: ({ letterTile }) => letterTile({ variant: "dark" }),
    manifest: { theme_color: "#111111", background_color: "#222222" },
  };
  const assets = Object.fromEntries(
    (await renderBrandAssets(brand, { id: "acme", tokens: kit.tokens, hooks })).map(
      ([path, contents]) => [path, contents],
    ),
  );
  expect(assets["apps/web/public/brand/mark-dark.svg"]).toContain('data-variant="dark"');
  expect(assets["apps/web/public/brand/mark-light.svg"]).toContain('data-variant="light"');
  expect(assets["apps/web/public/favicon.svg"]).toContain("<rect");
  expect(JSON.parse(assets["apps/web/public/site.webmanifest"]).theme_color).toBe("#111111");
});

test("the icon hook is told which icon it draws, so the favicon and app icons can differ", async () => {
  const kit = await loadBrandTheme("secretcity");
  const brand = { name: "Chores", tile: "c", family: "", theme: "acme" };
  const seen = [];
  const hooks = {
    icon: ({ purpose }) => {
      seen.push(purpose);
      return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" data-purpose="${purpose}"><rect width="64" height="64" fill="${purpose === "favicon" ? "none" : "#ffffff"}"/></svg>`;
    },
  };
  const assets = Object.fromEntries(
    await renderBrandAssets(brand, { id: "acme", tokens: kit.tokens, hooks }),
  );
  expect(assets["apps/web/public/favicon.svg"]).toContain('data-purpose="favicon"');
  expect(new Set(seen)).toEqual(new Set(["favicon", "app", "small", "maskable"]));
});

test("the page title follows the app name, and a default description does too", () => {
  const page = (title, description) =>
    `<head><meta name="description" content="${description}" /><title>${title}</title></head>`;
  expect(pageWithName(page("Kit", "Kit, built on Cloudflare Workers."), "Chores & co")).toBe(
    page("Chores &#38; co", "Chores &#38; co, built on Cloudflare Workers."),
  );
  expect(pageWithName(page("Kit", "Our own words."), "Chores")).toBe(
    page("Chores", "Our own words."),
  );
});
