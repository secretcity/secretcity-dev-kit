import type { ReactNode } from "react";

/**
 * Changes in text (docs/design-system.md, Badges): violet, never green and red, which mean health.
 * The styles are in `secretcity-components.css` (`.text-added`, `.text-removed`, `.changed-block`).
 */

/** Added or rewritten words: on a violet tint with a violet underline. */
export function TextAdded({ children }: { readonly children: ReactNode }) {
  return <ins className="text-added">{children}</ins>;
}

/** Removed words: struck through, in muted text. */
export function TextRemoved({ children }: { readonly children: ReactNode }) {
  return <del className="text-removed">{children}</del>;
}

/** A block that changed: a violet bar on its left edge. */
export function ChangedBlock({ children }: { readonly children: ReactNode }) {
  return <div className="changed-block">{children}</div>;
}
