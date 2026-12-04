import type { ReactNode } from "react";
import { Tooltip } from "@cloudflare/kumo/components/tooltip";
import { AssetIcon } from "./asset-icon.tsx";
import { atlasEntryHref, useFrameSettings } from "./frame-settings.tsx";

/** Props for {@link AssetRef}. */
export interface AssetRefProps {
  /** The asset's name as people say it: `paris-new`, `Office tunnel`. The most prominent text in its row. */
  readonly name: string;
  /**
   * The asset's entry id in the asset register. With it (and the asset register address in the frame settings) the name
   * is a link to the entry; without it the name renders the same way, with no link.
   */
  readonly entryId?: string;
  /**
   * The asset's vendor or product key, as the asset register records it: `cloudflare-d1`.
   * The icon registry turns it into the mark drawn at 16px before the name.
   */
  readonly vendor?: string;
  /** The kind of thing (`node`, `switch`, `tunnel`): picks the Phosphor glyph when the vendor has no mark. */
  readonly kind?: string;
  /** The asset's kind in words (`node`, `switch`, `tunnel`), in muted text after the name. Leave it out where the row already says. */
  readonly kindLabel?: string;
  /** The card shown on hover or focus: what it runs on, what depends on it, its health. The asset register supplies it. */
  readonly hoverCard?: ReactNode;
}

const NAME_CLASS = "shrink-0 whitespace-nowrap font-bold text-ink";
const LINK_CLASS = `${NAME_CLASS} underline decoration-line-strong underline-offset-[3px] hover:decoration-ink`;

/**
 * A reference to an asset in its one form: its mark at 16px, its name in bold ink as a link to its
 * the asset register entry, and optionally its kind in muted text. The mark comes from the icon registry by
 * `vendor` (falling back to the glyph for `kind`), and the asset register address from the frame settings,
 * so no page chooses an icon or builds the link by hand.
 */
export function AssetRef({ entryId, hoverCard, kind, kindLabel, name, vendor }: AssetRefProps) {
  const { atlasUrl } = useFrameSettings();
  const href = atlasEntryHref(atlasUrl, entryId);
  const body = (
    <>
      <span aria-hidden={true} className="inline-flex size-4 shrink-0 items-center justify-center">
        <AssetIcon
          size={16}
          {...(kind === undefined ? {} : { kind })}
          {...(vendor === undefined ? {} : { vendor })}
        />
      </span>
      {href === null ? (
        <span className={NAME_CLASS}>{name}</span>
      ) : (
        <a className={LINK_CLASS} data-atlas-entry={entryId} href={href}>
          {name}
        </a>
      )}
      {kindLabel ? <span className="min-w-0 font-normal text-ink-muted">{kindLabel}</span> : null}
    </>
  );
  const className = "inline-flex min-w-0 max-w-full items-center gap-1.5 align-middle";
  return hoverCard ? (
    <Tooltip
      align="start"
      content={hoverCard}
      render={<span className={className} data-standard-form="asset-ref" />}
      side="bottom"
    >
      {body}
    </Tooltip>
  ) : (
    <span className={className} data-standard-form="asset-ref">
      {body}
    </span>
  );
}
