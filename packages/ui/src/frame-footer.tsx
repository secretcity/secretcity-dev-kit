import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Popover } from "@cloudflare/kumo/components/popover";
import { DotsThree } from "@phosphor-icons/react";

/** One item at the right of the content footer: a status line, a link, a badge. */
export interface FrameFooterItem {
  /** Stable key. */
  readonly key: string;
  readonly content: ReactNode;
}

/** The gap between footer items, in pixels (`gap-5`). */
const ITEM_GAP = 20;
/** Room kept for the menu button when some items are folded (the button and one gap). */
const MENU_ROOM = 32 + ITEM_GAP;

/**
 * How many items fit on the line, from the left. When not all fit, room is kept for the menu
 * button that holds the rest.
 */
export function footerItemsThatFit(itemWidths: readonly number[], available: number): number {
  const total = itemWidths.reduce((sum, width) => sum + width, 0);
  if (total + ITEM_GAP * Math.max(0, itemWidths.length - 1) <= available) return itemWidths.length;
  let used = 0;
  let count = 0;
  for (const width of itemWidths) {
    const next = used + width + (count === 0 ? 0 : ITEM_GAP);
    if (next + MENU_ROOM > available) break;
    used = next;
    count += 1;
  }
  return count;
}

/** Props for {@link FrameFooter}. */
export interface FrameFooterProps {
  /** The app lockup at the left: `<app name> · <family>`. */
  readonly lockup: string;
  readonly items: readonly FrameFooterItem[];
  /** Grid placement, from the frame. */
  readonly className?: string;
  /** Takes the footer out of reach while the dock lies over the content. */
  readonly inert?: boolean;
}

/**
 * The content footer: 64px, on `chrome`, one line that never wraps and is never hidden. The app
 * lockup is at the left; the app's own items are at the right, and the ones that do not fit fold
 * into a menu at the right end.
 */
export function FrameFooter({ className, inert = false, items, lockup }: FrameFooterProps) {
  const rowRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const [fitting, setFitting] = useState(items.length);

  useLayoutEffect(() => {
    const row = rowRef.current;
    const measure = measureRef.current;
    if (!row || !measure) return undefined;
    const fit = () => {
      const widths = [...measure.children].map((child) => child.getBoundingClientRect().width);
      setFitting(footerItemsThatFit(widths, row.clientWidth));
    };
    fit();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    // The measuring copy is zero wide (so it never overflows the row): watch each item, whose width changes when a
    // web font loads, not the copy's own box.
    for (const child of measure.children) observer.observe(child);
    return () => observer.disconnect();
  }, [items]);

  const shown = items.slice(0, fitting);
  const folded = items.slice(fitting);
  return (
    <footer
      className={`flex h-16 min-w-0 items-center gap-5 overflow-hidden border-t border-line bg-chrome px-4 whitespace-nowrap sm:px-8 ${className ?? ""}`}
      data-frame-row="footer"
      inert={inert}
    >
      <span className="small shrink-0 text-ink-muted">{lockup}</span>
      <div
        className="small relative flex min-w-0 flex-1 items-center justify-end gap-5 overflow-hidden text-ink-muted"
        ref={rowRef}
      >
        {/* Every item, drawn once out of sight to be measured; never read out or focused. */}
        <div
          aria-hidden={true}
          className="pointer-events-none invisible absolute top-0 left-0 flex w-0 items-center gap-5 overflow-hidden"
          inert={true}
          ref={measureRef}
        >
          {items.map((item) => (
            <span className="shrink-0" key={item.key}>
              {item.content}
            </span>
          ))}
        </div>
        {shown.map((item) => (
          <span className="shrink-0" data-frame-footer-item={item.key} key={item.key}>
            {item.content}
          </span>
        ))}
      </div>
      {folded.length > 0 ? (
        <Popover>
          <Popover.Trigger
            render={
              <Button
                aria-label={`${folded.length} more in the footer`}
                className="shrink-0"
                data-frame-footer-menu=""
                icon={DotsThree}
                shape="square"
                size="sm"
                variant="ghost"
              />
            }
          />
          <Popover.Content align="end" side="top" sideOffset={8}>
            <ul className="small m-0 flex list-none flex-col gap-3 p-0 text-ink-muted">
              {folded.map((item) => (
                <li data-frame-footer-folded={item.key} key={item.key}>
                  {item.content}
                </li>
              ))}
            </ul>
          </Popover.Content>
        </Popover>
      ) : null}
    </footer>
  );
}
