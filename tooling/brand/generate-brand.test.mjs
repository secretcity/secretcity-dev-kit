import { expect, test } from "vite-plus/test";
import { icoFromPngs, readBrand, tileGlyphs, tileSvg } from "./generate-brand.mjs";

test("the brand block needs a display name and one lowercase tile letter", () => {
  expect(readBrand("brand:\n  name: Chores\n  tile: c\n")).toEqual({
    name: "Chores",
    tile: "c",
    family: "",
  });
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
