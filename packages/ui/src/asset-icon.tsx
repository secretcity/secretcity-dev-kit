import { resolveAssetIcon } from "./icon-registry.ts";

/** The sizes a mark or glyph is drawn at: 16px in rows and references, 20px in cards and the rail, 24px on maps. */
export const ASSET_ICON_SIZES = [16, 20, 24] as const;
export type AssetIconSize = (typeof ASSET_ICON_SIZES)[number];

/** Props for {@link AssetIcon}. It takes no class, style or colour: a mark is never recoloured. */
export interface AssetIconProps {
  /** The vendor or product key from the asset register: `cloudflare-d1`. */
  readonly vendor?: string;
  /** The kind of thing, for the fallback glyph when the vendor has no mark: `node`, `switch`, `tunnel`. */
  readonly kind?: string;
  readonly size?: AssetIconSize;
}

/**
 * The icon of a vendor or product, from the registry. A mark is drawn from its own file in its own
 * colours, with the light or dark form matching the mode; a missing mark falls back to the
 * Phosphor glyph for the kind, at the regular weight, in ink. A mark is identity, never state: it
 * is not tinted or greyed, and health is the badge beside it. Decorative: the name is always in
 * the text beside it.
 */
export function AssetIcon({ kind, size = 16, vendor }: AssetIconProps) {
  const resolved = resolveAssetIcon(vendor, kind);
  if (resolved.type === "glyph") {
    const Glyph = resolved.glyph;
    return (
      <Glyph
        aria-hidden={true}
        className="shrink-0 text-ink"
        data-asset-icon={resolved.reason}
        size={size}
        weight="regular"
      />
    );
  }
  const { mark } = resolved;
  const image = (source: string, className?: string) => (
    <img
      alt=""
      className={className}
      data-asset-icon="mark"
      decoding="async"
      draggable={false}
      height={size}
      // Lazy: the form for the other mode is not drawn, so it is not fetched either.
      loading="lazy"
      src={source}
      width={size}
    />
  );
  return mark.light === mark.dark ? (
    image(mark.light, "asset-mark")
  ) : (
    <>
      {image(mark.light, "asset-mark asset-mark-on-light")}
      {image(mark.dark, "asset-mark asset-mark-on-dark")}
    </>
  );
}
