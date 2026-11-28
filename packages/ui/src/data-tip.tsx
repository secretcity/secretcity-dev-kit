import { useEffect, useState, type ReactNode } from "react";

/**
 * Detail on hover: every mark on a chart, cell in a strip and region on a map carries a short
 * popover, a title and one or two points. `dataTip` writes it onto the element; one `DataTipLayer`
 * per page draws it on hover and on keyboard focus, and Escape closes it. A popover never holds the
 * only copy of a figure: the figure is also in the chart, its legend or a table.
 */

/** The attributes `dataTip` puts on an element. */
export interface DataTipProps {
  readonly "data-tip": string;
  readonly tabIndex: 0;
}

const SEPARATOR = "|";

/**
 * The popover for one mark: its title, then one or two points. Wrap a figure in `*` to set it in
 * ink and semibold: `dataTip("Region east", "*2.7k/s* to the hub")`.
 */
export function dataTip(title: string, ...points: readonly string[]): DataTipProps {
  return {
    "data-tip": [title, ...points.slice(0, 2)]
      .map((part) => part.replaceAll(SEPARATOR, "/"))
      .join(SEPARATOR),
    tabIndex: 0,
  };
}

/** A tip read back: the title and its points. */
export interface ParsedTip {
  readonly title: string;
  readonly points: readonly string[];
}

/** Splits a `data-tip` value into its title and points. */
export function parseTip(value: string): ParsedTip {
  const [title = "", ...points] = value.split(SEPARATOR);
  return { title, points };
}

/** A point with its `*figure*` parts set in ink. */
export function TipPoint({ text }: { readonly text: string }): ReactNode {
  const parts = text.split("*");
  return parts.map((part, index) =>
    index % 2 === 1 ? <em key={index}>{part}</em> : <span key={index}>{part}</span>,
  );
}

interface Shown {
  readonly tip: ParsedTip;
  readonly left: number;
  readonly top: number;
  readonly below: boolean;
}

const GAP = 10;
const WIDTH = 240;

/** Above the element when there is room, else below it; never off the side of the window. */
function placeFor(target: Element): { left: number; top: number; below: boolean } {
  const box = target.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - WIDTH - 8, box.left + box.width / 2 - 24));
  const above = box.top - GAP;
  return above > 80
    ? { left, top: above, below: false }
    : { left, top: box.bottom + GAP, below: true };
}

/**
 * Draws the popover of whichever `[data-tip]` element the pointer is over or the keyboard is on.
 * Render it once per page, inside the frame.
 */
export function DataTipLayer() {
  const [shown, setShown] = useState<Shown | null>(null);

  useEffect(() => {
    const show = (event: Event) => {
      const target = (event.target as Element | null)?.closest?.("[data-tip]");
      const value = target?.getAttribute("data-tip");
      if (!target || !value) return;
      setShown({ tip: parseTip(value), ...placeFor(target) });
    };
    const hide = (event: Event) => {
      const target = (event.target as Element | null)?.closest?.("[data-tip]");
      if (target) setShown(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShown(null);
    };
    // On scroll, follow the focused mark (focus can scroll it into view) or close the popover.
    const clear = () => {
      const focused = document.activeElement?.closest?.("[data-tip]");
      const value = focused?.getAttribute("data-tip");
      setShown(focused && value ? { tip: parseTip(value), ...placeFor(focused) } : null);
    };
    document.addEventListener("mouseover", show);
    document.addEventListener("mouseout", hide);
    document.addEventListener("focusin", show);
    document.addEventListener("focusout", hide);
    document.addEventListener("keydown", escape);
    window.addEventListener("scroll", clear, true);
    return () => {
      document.removeEventListener("mouseover", show);
      document.removeEventListener("mouseout", hide);
      document.removeEventListener("focusin", show);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("scroll", clear, true);
    };
  }, []);

  if (!shown) return null;
  return (
    <div
      className="sc-tipbox"
      role="tooltip"
      style={{
        left: shown.left,
        top: shown.top,
        ...(shown.below ? {} : { transform: "translateY(-100%)" }),
      }}
    >
      <b>{shown.tip.title}</b>
      {shown.tip.points.map((point, index) => (
        <span key={index}>
          <TipPoint text={point} />
        </span>
      ))}
    </div>
  );
}
