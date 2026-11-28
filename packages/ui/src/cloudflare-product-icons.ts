import type { IconMark } from "./icon-registry.ts";

/**
 * THE PLACE AN APP'S OWN PRODUCT ICONS DROP IN.
 *
 * The public kit ships none: logos belong to their owners, and Cloudflare's trademark guidelines
 * require its written permission for its logos, so each product resolves to its Phosphor glyph
 * from `CLOUDFLARE_PRODUCT_STAND_INS` in `icon-registry.ts`. An app that holds that permission, or
 * its own artwork, can fill this table:
 * 1. Put the SVG files in `assets/icons/`, one per key (`cloudflare-workers.svg`, ...).
 * 2. Import each file with `?no-inline` and add it here under the same key.
 * 3. Pin each file by checksum in a test, so none is recoloured later.
 *
 * `AssetIcon` and `AssetRef` pick a mark over a glyph by themselves.
 */
export const CLOUDFLARE_PRODUCT_MARKS: Readonly<Partial<Record<string, IconMark>>> = {};
