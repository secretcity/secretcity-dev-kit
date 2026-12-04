import { expect, test } from "vite-plus/test";
import { BLOCK_PAGES, PATTERN_PAGES } from "./site-map.ts";

const HOME: string = Object.values(
  import.meta.glob("../pages/home-page.tsx", { eager: true, import: "default", query: "?raw" }),
)[0] as string;

test("Home has one pattern card for every pattern and building-block page, with a file to copy", () => {
  for (const page of [...PATTERN_PAGES, ...BLOCK_PAGES]) {
    const card = new RegExp(`"${page.path}": \\{[\\s\\S]*?file: "(apps/web/src/pages/[^"]+)"`).exec(
      HOME,
    );
    expect(card, page.path).not.toBeNull();
  }
});

test("Home holds no typed count and no colour literal", () => {
  expect(HOME).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
  expect(HOME).not.toMatch(/\b(fifteen|five|nine|eighteen)\b/i);
});
