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
  /** Every mark starts tabbable; `DataTipLayer` leaves one tab stop per group of sibling marks. */
  readonly tabIndex: 0;
  /** The tip read as one line, so a mark has a name for a screen reader. */
  readonly "aria-label": string;
  /**
   * `img`, which lets a bare `span`, `i` or `circle` carry a name. On a `li` or `td`, which keep
   * their own role, spread then set `role={undefined}`; the `aria-label` still names them.
   */
  readonly role: "img";
}

const SEPARATOR = "|";

/**
 * The popover for one mark: its title, then one or two points. Wrap a figure in `*` to set it in
 * ink and semibold: `dataTip("Region east", "*2.7k/s* to the hub")`.
 */
export function dataTip(title: string, ...points: readonly string[]): DataTipProps {
  const parts = [title, ...points.slice(0, 2)].map((part) => part.replaceAll(SEPARATOR, "/"));
  return {
    "data-tip": parts.join(SEPARATOR),
    tabIndex: 0,
    "aria-label": parts.map((part) => part.replaceAll("*", "")).join(", "),
    role: "img",
  };
}

/** The marks that share `mark`'s parent: the group its arrow keys move within. */
export function tipGroup(mark: Element): Element[] {
  const parent = mark.parentElement;
  return parent
    ? Array.from(parent.children).filter((child) => child.hasAttribute("data-tip"))
    : [mark];
}

/**
 * One tab stop per group: the `current` mark of each group of sibling marks is tabbable, the rest
 * are not. With no `current`, the first mark in the group is.
 */
export function setTabStops(root: ParentNode, current?: Element): void {
  const seen = new Set<Element | null>();
  for (const mark of Array.from(root.querySelectorAll("[data-tip]"))) {
    const parent = mark.parentElement;
    if (seen.has(parent)) continue;
    seen.add(parent);
    const group = tipGroup(mark);
    const stop = current && group.includes(current) ? current : group[0];
    for (const member of group) member.setAttribute("tabindex", member === stop ? "0" : "-1");
  }
}

/** Where an arrow, Home or End key moves from `index` among `count` marks; -1 when it does not. */
export function nextTipIndex(key: string, index: number, count: number): number {
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return Math.min(count - 1, index + 1);
    case "ArrowLeft":
    case "ArrowUp":
      return Math.max(0, index - 1);
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return -1;
  }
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
    // Roving tab stop: arrows, Home and End move focus among sibling marks; the popover follows.
    const keys = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setShown(null);
        return;
      }
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const mark = (event.target as Element | null)?.closest?.("[data-tip]");
      if (!mark || mark !== event.target) return;
      const group = tipGroup(mark);
      const next = nextTipIndex(event.key, group.indexOf(mark), group.length);
      const target = group[next];
      if (next < 0 || !(target instanceof HTMLElement || target instanceof SVGElement)) return;
      event.preventDefault();
      setTabStops(document, target);
      target.focus();
    };
    // Marks drawn later (a page change, a chart that loads) join their group's tab stop.
    let frame = 0;
    const settle = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setTabStops(document, document.activeElement ?? undefined),
      );
    };
    const observer = new MutationObserver(settle);
    observer.observe(document.body, { childList: true, subtree: true });
    setTabStops(document);
    const focusIn = (event: Event) => {
      const mark = (event.target as Element | null)?.closest?.("[data-tip]");
      if (mark) setTabStops(document, mark);
    };
    document.addEventListener("focusin", focusIn);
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
    document.addEventListener("keydown", keys);
    window.addEventListener("scroll", clear, true);
    return () => {
      document.removeEventListener("mouseover", show);
      document.removeEventListener("mouseout", hide);
      document.removeEventListener("focusin", show);
      document.removeEventListener("focusout", hide);
      document.removeEventListener("keydown", keys);
      document.removeEventListener("focusin", focusIn);
      observer.disconnect();
      cancelAnimationFrame(frame);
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
