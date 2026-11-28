/// <reference types="node" />

import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { ASSET_ICON_SIZES, AssetIcon } from "./asset-icon.tsx";
import { CLOUDFLARE_PRODUCT_MARKS } from "./cloudflare-product-icons.ts";
import {
  CLOUDFLARE_PRODUCT_STAND_INS,
  ICON_KEYS,
  KIND_GLYPHS,
  resolveAssetIcon,
} from "./icon-registry.ts";

test("every Cloudflare product key resolves to its Phosphor glyph, and the public kit ships no product marks", () => {
  expect(Object.keys(CLOUDFLARE_PRODUCT_MARKS)).toEqual([]);
  for (const key of Object.keys(CLOUDFLARE_PRODUCT_STAND_INS)) {
    const resolved = resolveAssetIcon(key);
    expect(resolved, key).toMatchObject({ type: "glyph", reason: "stand-in" });
  }
  // A product with no stand-in still resolves, to the Cloudflare product glyph.
  expect(resolveAssetIcon("cloudflare-logpush")).toMatchObject({ type: "glyph", reason: "kind" });
});

test("every registered key resolves, and so does anything else", () => {
  expect(ICON_KEYS).toHaveLength(Object.keys(CLOUDFLARE_PRODUCT_STAND_INS).length);
  for (const key of ICON_KEYS) expect(resolveAssetIcon(key), key).toBeDefined();
  for (const kind of Object.keys(KIND_GLYPHS)) {
    expect(resolveAssetIcon("no-such-vendor", kind), kind).toMatchObject({
      type: "glyph",
      reason: "kind",
    });
  }
  expect(resolveAssetIcon()).toMatchObject({ type: "glyph", reason: "unknown" });
  expect(resolveAssetIcon("no-such-vendor", "no-such-kind")).toMatchObject({ reason: "unknown" });
  expect(resolveAssetIcon(" Cloudflare-D1 ")).toMatchObject({ type: "glyph", reason: "stand-in" });
  // A key is never read off the prototype.
  expect(resolveAssetIcon("constructor")).toMatchObject({ reason: "unknown" });
});

test("a fallback is a Phosphor glyph at the regular weight, in ink, at 16, 20 or 24px", () => {
  expect(ASSET_ICON_SIZES).toEqual([16, 20, 24]);
  for (const size of ASSET_ICON_SIZES) {
    const html = renderToStaticMarkup(<AssetIcon kind="node" size={size} vendor="cloudflare-d1" />);
    expect(html).toMatch(/^<svg /);
    expect(html).toContain(`width="${size}"`);
    expect(html).toContain(`height="${size}"`);
    expect(html).toContain('class="shrink-0 text-ink"');
    expect(html).toContain('data-asset-icon="stand-in"');
    expect(html).toContain('aria-hidden="true"');
  }
  expect(renderToStaticMarkup(<AssetIcon kind="switch" vendor="no-such-vendor" />)).toContain(
    'data-asset-icon="kind"',
  );
});

const stylesheets = [
  "./secretcity-theme.css",
  "./secretcity-overrides.css",
  "./secretcity-components.css",
]
  .map((name) => readFileSync(new URL(name, import.meta.url), "utf8"))
  .join("\n");

test("no stylesheet in the package recolours, greys or fades a mark", () => {
  const rules = [...stylesheets.matchAll(/([^{}]*asset-mark[^{}]*)\{([^}]*)\}/g)];
  expect(rules.length).toBeGreaterThan(0);
  for (const [, selector, body] of rules) {
    expect(body, selector).not.toMatch(/filter|opacity|mix-blend|color|background|mask/);
  }
});
