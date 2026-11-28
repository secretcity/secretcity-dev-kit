import {
  AppWindow,
  Archive,
  BatteryCharging,
  Broadcast,
  Camera,
  Cloud,
  Cpu,
  Cube,
  Database,
  Desktop,
  FlowArrow,
  Folder,
  Globe,
  HardDrives,
  Key,
  Lightning,
  LockKey,
  Network,
  Path,
  Queue,
  Robot,
  ShieldCheck,
  TreeStructure,
  WifiHigh,
  type Icon,
} from "@phosphor-icons/react";
import { CLOUDFLARE_PRODUCT_MARKS } from "./cloudflare-product-icons.ts";

/**
 * The icon registry: the one table that maps a vendor or product key to its icon (docs/design-system.md,
 * Iconography). The asset register records the vendor and product of each entry, so `AssetRef` picks the icon
 * by itself and nothing chooses one by hand.
 *
 * The public kit ships no third-party logos, because their owners' trademark terms do not allow
 * redistribution. Every key resolves to a Phosphor glyph in ink. An app that holds the right to use
 * a mark adds it to `CLOUDFLARE_PRODUCT_MARKS` (`cloudflare-product-icons.ts`): that table takes a
 * file per key and is drawn in its own colours, never recoloured.
 */

/** A product's own mark, as files. */
export interface IconMark {
  /** What the mark is of, for the registry's own listing. */
  readonly name: string;
  /** The file drawn on light surfaces. */
  readonly light: string;
  /** The file drawn on dark surfaces; the same file when the mark has one form. */
  readonly dark: string;
}

/**
 * Cloudflare products and their Phosphor glyphs: what the apps draw for a product, in ink like any
 * Phosphor glyph. An app may register its own icons in `cloudflare-product-icons.ts`.
 */
export const CLOUDFLARE_PRODUCT_STAND_INS = {
  "cloudflare-access": LockKey,
  "cloudflare-ai-gateway": Robot,
  "cloudflare-d1": Database,
  "cloudflare-durable-objects": Cube,
  "cloudflare-kv": Folder,
  "cloudflare-pipelines": FlowArrow,
  "cloudflare-queues": Queue,
  "cloudflare-r2": Archive,
  "cloudflare-workers": Lightning,
  "cloudflare-workflows": TreeStructure,
} as const satisfies Readonly<Record<string, Icon>>;

/** The Phosphor glyph for a kind of thing, when it has no mark of its own. */
export const KIND_GLYPHS = {
  "access-point": WifiHigh,
  app: AppWindow,
  camera: Camera,
  "cloudflare-product": Cloud,
  database: Database,
  dns: Globe,
  gateway: Broadcast,
  guest: Desktop,
  key: Key,
  network: Network,
  node: Cpu,
  power: BatteryCharging,
  security: ShieldCheck,
  server: HardDrives,
  service: Cube,
  storage: Archive,
  switch: Network,
  tunnel: Path,
} as const satisfies Readonly<Record<string, Icon>>;

/** The glyph for a kind the registry does not know, or for no kind at all. */
export const UNKNOWN_KIND_GLYPH: Icon = Cube;

/** A Cloudflare product the registry knows. */
export type CloudflareProductKey = keyof typeof CLOUDFLARE_PRODUCT_STAND_INS;
/** A kind of thing with a glyph of its own. */
export type AssetKind = keyof typeof KIND_GLYPHS;

/** Every key the registry resolves to something of its own: the Cloudflare products. */
export const ICON_KEYS: readonly string[] = Object.keys(CLOUDFLARE_PRODUCT_STAND_INS).sort();

/** What a key resolves to: a mark drawn from its files, or a Phosphor glyph drawn in ink. */
export type ResolvedIcon =
  | { readonly type: "mark"; readonly mark: IconMark }
  | {
      readonly type: "glyph";
      readonly glyph: Icon;
      readonly reason: "stand-in" | "kind" | "unknown";
    };

const has = <T extends object>(table: T, key: string): key is Extract<keyof T, string> =>
  Object.hasOwn(table, key);

/**
 * Resolves a vendor or product key to its icon. In order: the Cloudflare
 * product's real icon, once supplied; the product's Phosphor stand-in; the Phosphor glyph for the
 * kind; the glyph for an unknown kind. It always resolves, so a gap looks deliberate and is easy
 * to spot and fill.
 */
export function resolveAssetIcon(vendor?: string, kind?: string): ResolvedIcon {
  const key = vendor?.trim().toLowerCase() ?? "";
  const productMark = has(CLOUDFLARE_PRODUCT_MARKS, key)
    ? CLOUDFLARE_PRODUCT_MARKS[key]
    : undefined;
  if (productMark !== undefined) return { type: "mark", mark: productMark };
  if (has(CLOUDFLARE_PRODUCT_STAND_INS, key)) {
    return { type: "glyph", glyph: CLOUDFLARE_PRODUCT_STAND_INS[key], reason: "stand-in" };
  }
  const kindKey = kind?.trim().toLowerCase() ?? "";
  if (has(KIND_GLYPHS, kindKey))
    return { type: "glyph", glyph: KIND_GLYPHS[kindKey], reason: "kind" };
  if (key.startsWith("cloudflare-")) {
    return { type: "glyph", glyph: KIND_GLYPHS["cloudflare-product"], reason: "kind" };
  }
  return { type: "glyph", glyph: UNKNOWN_KIND_GLYPH, reason: "unknown" };
}
