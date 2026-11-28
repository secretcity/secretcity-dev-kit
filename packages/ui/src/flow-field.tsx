import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";

/**
 * Flows: a hairline rail at a third strength, comets with a faint tail and a bright head that ease
 * along it, and a ring that pings where each comet arrives. Ported from the secretcity ops
 * app's flow link and its free-path variant.
 *
 * Every moving part animates `stroke-dashoffset`, `transform` or `opacity` only (the `sc-flow-*`
 * rules in secretcity-viz.css), so nothing re-lays out the page. The animations pause while the
 * field is off screen and stop under reduced motion, where each link keeps a still comet near its
 * arrival end so its state still reads.
 */

/** A point in the flow field's own coordinates (its viewBox). */
export interface FlowPoint {
  readonly x: number;
  readonly y: number;
}

/**
 * The two shapes of a connector: a straight `beam` within a row, a curved `arc` between places or
 * cards.
 */
export const FLOW_SHAPES = ["beam", "arc"] as const;
export type FlowShape = (typeof FLOW_SHAPES)[number];

/**
 * A flow's colour, by meaning: `neutral` (muted ink) by default, `info` for information moving,
 * `change` for something changing, and the four health states of the link itself. A theme restyles
 * a state through `--sc-flow-colour` on `.sc-flow[data-state="…"]`.
 */
export const FLOW_STATES = [
  "neutral",
  "info",
  "change",
  "good",
  "warn",
  "serious",
  "crit",
] as const;
export type FlowState = (typeof FLOW_STATES)[number];

/** Activity is pace: seconds one comet takes to cross the link. */
export const FLOW_PACE_SECONDS = { slow: 4.8, steady: 3.2, fast: 1.8 } as const;
export type FlowPace = keyof typeof FLOW_PACE_SECONDS;

/** Volume is comet count: at most this many are in flight on one link. */
export const FLOW_MAX_PULSES = 6;

/** How far along the gap an arc's control points sit: 0.5 gives a smooth S between the ends. */
const ARC_TENSION = 0.5;

/**
 * The SVG path of a connector from `from` to `to`. A beam is a straight line. An arc leaves and
 * arrives along the main direction of travel (horizontal tangents when it travels further across
 * than down, vertical otherwise), so links between cards meet their edges square.
 */
export function flowPath(shape: FlowShape, from: FlowPoint, to: FlowPoint): string {
  if (shape === "beam") return `M${from.x} ${from.y} L${to.x} ${to.y}`;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const reach = dx * ARC_TENSION;
    return `M${from.x} ${from.y} C${from.x + reach} ${from.y} ${to.x - reach} ${to.y} ${to.x} ${to.y}`;
  }
  const reach = dy * ARC_TENSION;
  return `M${from.x} ${from.y} C${from.x} ${from.y + reach} ${to.x} ${to.y - reach} ${to.x} ${to.y}`;
}

/** Volume as comets: one to four by a flow's share of the largest; none for none. */
export function pulsesForShare(value: number, largest: number): number {
  if (value <= 0 || largest <= 0) return 0;
  return Math.max(1, Math.min(4, Math.round(1 + (3 * value) / largest)));
}

/**
 * Which way a flow runs along its connector: `forward` from `from` to `to`, `return` back from `to`
 * to `from`. Written to `data-direction`, so a theme that colours a comet along its journey can run
 * that colour back on a return flow.
 */
export const FLOW_DIRECTIONS = ["forward", "return"] as const;
export type FlowDirection = (typeof FLOW_DIRECTIONS)[number];

/** Props shared by {@link FlowLink} and {@link FlowPath}. */
export interface FlowMotionProps {
  readonly state?: FlowState;
  /** Volume: comets in flight at once, 0 to 6. 0 draws the rail alone. */
  readonly pulses?: number;
  /** Activity: how fast each comet crosses. */
  readonly pace?: FlowPace;
  /**
   * Inactive but real: the rail is drawn dotted and muted with nothing moving on it, and the end
   * node is hollow.
   */
  readonly held?: boolean;
  /**
   * More classes on the flow's group (beside `sc-flow`), so a theme can restyle one flow through
   * its own tokens or CSS variables without forking the component.
   */
  readonly className?: string;
}

/** Props for {@link FlowLink}. */
export interface FlowLinkProps extends FlowMotionProps {
  readonly shape: FlowShape;
  readonly from: FlowPoint;
  readonly to: FlowPoint;
  /** The ring at the arrival end that pings as each comet arrives. Default true. */
  readonly arrival?: boolean;
  /**
   * `return` runs the comets back from `to` to `from`, with the arrival ring at `from`; the
   * connector keeps its shape. Default `forward`.
   */
  readonly direction?: FlowDirection;
}

/** One connector inside a {@link FlowField}, between two points. */
export function FlowLink({
  arrival = true,
  direction = "forward",
  from,
  shape,
  to,
  ...motion
}: FlowLinkProps) {
  const [start, end] = direction === "return" ? [to, from] : [from, to];
  return (
    <FlowPath
      d={flowPath(shape, start, end)}
      direction={direction}
      shape={shape}
      {...motion}
      {...(arrival ? { arrival: end } : {})}
    />
  );
}

/** Props for {@link FlowPath}. */
export interface FlowPathProps extends FlowMotionProps {
  /** The path, in the flow field's own coordinates. */
  readonly d: string;
  /** Where the flow arrives: the ring that pings there. Left out: no arrival mark. */
  readonly arrival?: FlowPoint;
  /** Written to `data-shape`; `path` for a free path. */
  readonly shape?: FlowShape | "path";
  /**
   * Written to `data-direction` only: a free path already runs the way its `d` is drawn. Say
   * `return` when that path is a flow coming back, so a theme can run its colour back too.
   */
  readonly direction?: FlowDirection;
}

/**
 * A flow along a path of its own (a trunk that turns corners, say): {@link FlowLink} in everything
 * but its shape.
 */
export function FlowPath({
  arrival,
  className,
  d,
  direction = "forward",
  held = false,
  pace = "steady",
  pulses = 2,
  shape = "path",
  state = "neutral",
}: FlowPathProps) {
  const seconds = FLOW_PACE_SECONDS[pace];
  const count = held ? 0 : Math.min(Math.max(Math.round(pulses), 0), FLOW_MAX_PULSES);
  const timing = {
    "--sc-flow-duration": `${seconds}s`,
    "--sc-flow-ping-duration": `${count === 0 ? seconds : seconds / count}s`,
  } as CSSProperties;
  return (
    <g
      className={className ? `sc-flow ${className}` : "sc-flow"}
      data-direction={direction === "return" ? "return" : undefined}
      data-held={held ? "true" : undefined}
      data-idle={count === 0}
      data-shape={shape}
      data-state={state}
      style={timing}
    >
      <path className="sc-flow-rail" d={d} pathLength={100} />
      <path className="sc-flow-static" d={d} pathLength={100} />
      {Array.from({ length: count }, (_, index) => (
        <g
          className="sc-flow-pulse"
          key={index}
          style={{ "--sc-flow-delay": `${(-index * seconds) / count}s` } as CSSProperties}
        >
          <path className="sc-flow-tail" d={d} pathLength={100} />
          <path className="sc-flow-head" d={d} pathLength={100} />
        </g>
      ))}
      {arrival === undefined ? null : (
        <g transform={`translate(${arrival.x} ${arrival.y})`}>
          {count > 0 ? <circle className="sc-flow-ring" r={7} /> : null}
          <circle className="sc-flow-node" r={2.5} />
        </g>
      )}
    </g>
  );
}

/** Props for {@link FlowField}. */
export interface FlowFieldProps {
  /** What the picture shows, read out in place of the drawing. Empty: the field is decorative. */
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly children: ReactNode;
  /**
   * `auto` follows the reader's prefers-reduced-motion setting; `reduced` always shows the still
   * picture (the state colours stay, nothing moves).
   */
  readonly motion?: "auto" | "reduced";
  readonly className?: string;
  /** Stretch the drawing to its box (a beam across a row) instead of keeping its proportions. */
  readonly stretch?: boolean;
}

/**
 * The svg that holds {@link FlowLink}s and {@link FlowPath}s, scaled to its container's width. Its
 * animations pause while it is off screen and stop under prefers-reduced-motion.
 */
export function FlowField({
  children,
  className,
  height,
  label,
  motion = "auto",
  stretch = false,
  width,
}: FlowFieldProps) {
  const ref = useRef<SVGSVGElement>(null);
  const offscreen = useOffscreen(ref);
  return (
    <svg
      className={className ? `sc-flow-field ${className}` : "sc-flow-field"}
      ref={ref}
      viewBox={`0 0 ${width} ${height}`}
      {...(stretch ? { preserveAspectRatio: "none" } : {})}
      {...(label === "" ? { "aria-hidden": true } : { role: "img", "aria-label": label })}
      data-motion={motion}
      data-offscreen={offscreen}
    >
      {children}
    </svg>
  );
}

/** Whether the element is outside the viewport; false until measured, and where unsupported. */
export function useOffscreen(ref: RefObject<Element | null>): boolean {
  const [offscreen, setOffscreen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) setOffscreen(!entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return offscreen;
}

/** True while the reader asks for reduced motion; true until measured, so nothing starts early. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(true);
  useEffect(() => {
    const query =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : undefined;
    if (!query) {
      setReduced(false);
      return;
    }
    setReduced(query.matches);
    const change = () => setReduced(query.matches);
    query.addEventListener("change", change);
    return () => query.removeEventListener("change", change);
  }, []);
  return reduced;
}

/** False while the browser tab is hidden. */
export function useTabVisible(): boolean {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const change = () => setVisible(document.visibilityState !== "hidden");
    change();
    document.addEventListener("visibilitychange", change);
    return () => document.removeEventListener("visibilitychange", change);
  }, []);
  return visible;
}
