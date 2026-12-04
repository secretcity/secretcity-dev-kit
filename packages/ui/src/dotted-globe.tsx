import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { PlaceMark } from "./brand-marks.tsx";
import { stateColour, type MarkState } from "./chart-series.ts";
import { dataTip } from "./data-tip.tsx";
import { formatNumber } from "./format-value.ts";
import {
  FlowPath,
  useOffscreen,
  useReducedMotion,
  useTabVisible,
  type FlowDirection,
  type FlowPace,
  type FlowState,
} from "./flow-field.tsx";
import {
  bubbleRadius,
  globeArcPath,
  globeDotsPath,
  graticulePaths,
  landDots,
  projectGlobe,
  type GlobeCentre,
} from "./globe-projection.ts";
import { RankedBars } from "./viz-charts.tsx";

/**
 * A dotted globe: one orthographic view, the land as dots, translucent bubbles sized by a value at
 * each place, and named places drawn with the theme's place mark for their kind. It turns a few
 * degrees back and forth, and stops under the pointer, on focus, off screen, in a hidden tab and under reduced
 * motion. The land loads on demand; if it fails, the places are a ranked list.
 *
 * It keeps its sizes, turn, pauses, bubbles and fallback fixed. Status cards are the kit's `dataTip` popovers.
 */

const SIZE = 600;
const RADIUS = 270;
const MAX_BUBBLE = 30;
const MARK_SIZE = 8;
/** How far the globe turns either way, in degrees of longitude, and how long one swing takes. */
const TURN_DEGREES = 10;
const TURN_PERIOD_MS = 40_000;
/** The turn is redrawn no faster than this. */
const TURN_STEP_MS = 100;

/** One place on the globe. */
export interface GlobePlace {
  /** A short code, written beside the place: "NE", "SYD". */
  readonly id: string;
  /** The place's name, the title of its card. */
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  /** The bubble's value; 0 or left out draws no bubble. */
  readonly value?: number;
  /** A named kind ("origin", "edge"): the place is drawn with that kind's place mark. */
  readonly kind?: string;
  /** Its health: a bubble takes the colour, a mark shows a corner dot when it needs a look. */
  readonly state?: MarkState;
  /** Write its code beside it. Default true. */
  readonly labelled?: boolean;
  /** One more line for its card. */
  readonly detail?: string;
  /**
   * The bubble's colour, as a design token name ("data-2", "info") or a CSS custom property
   * ("--my-theme-ramp-3", "var(--my-theme-ramp-3)"); anything else is ignored. Default the
   * information blue. A bubble that needs a look keeps its health colour.
   */
  readonly bubbleColour?: string;
  /**
   * Which side of the place its label sits: `auto` (default) writes it to the right, and to the
   * left towards the globe's right edge so it stays inside the globe.
   */
  readonly labelSide?: LabelSide;
}

/** Which side of a place its label sits; `auto` lets the component choose. */
export const LABEL_SIDES = ["auto", "left", "right"] as const;
export type LabelSide = (typeof LABEL_SIDES)[number];

/**
 * A colour given as a token name or a CSS custom property, as a CSS value: "data-2" is
 * `var(--data-2)`, "--ramp-3" is `var(--ramp-3)`, "var(--ramp-3)" is kept. Anything else (a hex,
 * a colour name with spaces, a url) is undefined, so colours only ever come from the theme.
 */
export function themeColourValue(colour: string | undefined): string | undefined {
  if (colour === undefined) return undefined;
  const name = /^var\(\s*(--[a-z0-9-]+)\s*\)$/i.exec(colour)?.[1] ?? colour;
  if (/^--[a-z0-9-]+$/i.test(name)) return `var(${name})`;
  if (/^[a-z][a-z0-9-]*$/i.test(name)) return `var(--${name})`;
  return undefined;
}

/** One end of a flow on the globe: a place's `id`, or a latitude and longitude. */
export type GlobeFlowEnd = string | GlobeCentre;

/**
 * A flow drawn on the globe: a great-circle arc lifted off the sphere, turning with the globe and
 * passing behind it on the far side, with the kit's comets on it.
 */
export interface GlobeFlow {
  readonly from: GlobeFlowEnd;
  readonly to: GlobeFlowEnd;
  /** The flow's colour by meaning; default `info`. */
  readonly state?: FlowState;
  /** Comets in flight at once, 0 to 6; default 2. */
  readonly pulses?: number;
  readonly pace?: FlowPace;
  readonly held?: boolean;
  /** `return` runs the comets back from `to` to `from`. Default `forward`. */
  readonly direction?: FlowDirection;
  /** More classes on the flow's group, for a theme's own styling. */
  readonly className?: string;
  /** The ring that pings where the comets arrive, while that end is on the near side. Default true. */
  readonly arrival?: boolean;
}

/** The land's loading state. */
export type GlobeLand =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly dots: readonly (readonly [number, number])[] }
  | { readonly kind: "failed" };

/** The land dots, loaded once on demand. */
export function useGlobeLand(): GlobeLand {
  const [land, setLand] = useState<GlobeLand>({ kind: "loading" });
  useEffect(() => {
    let alive = true;
    import("./globe-land.ts")
      .then((module) => {
        if (alive) {
          setLand({
            kind: "ready",
            dots: landDots(module.LAND_ROWS, module.LAND_TOP, module.LAND_STEP),
          });
        }
      })
      .catch(() => {
        if (alive) setLand({ kind: "failed" });
      });
    return () => {
      alive = false;
    };
  }, []);
  return land;
}

/** The turn's offset in degrees, moving while `active`; it holds where it is when paused. */
function useTurn(active: boolean): number {
  const [offset, setOffset] = useState(0);
  const elapsed = useRef(0);
  useEffect(() => {
    if (!active) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      elapsed.current += Math.min(now - last, 4 * TURN_STEP_MS);
      last = now;
      setOffset(TURN_DEGREES * Math.sin((elapsed.current / TURN_PERIOD_MS) * 2 * Math.PI));
    }, TURN_STEP_MS);
    return () => window.clearInterval(timer);
  }, [active]);
  return offset;
}

/** The kit's standard form: 4,100 under ten thousand, then compact (192k, 12.9k, 2.5M). */
const compact = (value: number) => formatNumber(value, { compact: value >= 10_000 });

/**
 * Keeps each label inside the globe's box: a label that would cross an edge is shifted back in
 * (set as `--sc-shift`), measured after every draw.
 */
function useLabelClamp(ref: RefObject<HTMLDivElement | null>) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const edge = box.getBoundingClientRect();
    const labels = Array.from(box.querySelectorAll<HTMLElement>(".sc-globe-label"));
    for (const label of labels) label.style.removeProperty("--sc-shift");
    for (const label of labels) {
      const rect = label.getBoundingClientRect();
      const shift =
        rect.left < edge.left
          ? edge.left - rect.left
          : rect.right > edge.right
            ? edge.right - rect.right
            : 0;
      if (shift !== 0) label.style.setProperty("--sc-shift", `${shift.toFixed(1)}px`);
    }
  });
}

/** Props for {@link DottedGlobe}. */
export interface DottedGlobeProps {
  readonly places: readonly GlobePlace[];
  /** Where the globe looks. */
  readonly centre: GlobeCentre;
  /** What the globe shows, in a sentence, read out in its place. */
  readonly label: string;
  /** What a bubble's value counts, for the legend and cards: "requests". */
  readonly valueWord?: string;
  /** Writes a value; default compact ("12.9k"). */
  readonly formatValue?: (value: number) => string;
  /** `reduced` never turns, whatever the reader's setting. */
  readonly motion?: "auto" | "reduced";
  /**
   * Flows between places (or any two points), drawn on the globe over the bubbles and under the
   * place marks, projected with the globe's turn and hidden on its far side.
   */
  readonly flows?: readonly GlobeFlow[];
}

/** Props for {@link DottedGlobeView}: the globe with its land and turn given. */
export interface DottedGlobeViewProps extends DottedGlobeProps {
  readonly land: GlobeLand;
  /** Degrees of longitude the globe is turned from `centre`. */
  readonly turn?: number;
  /** The globe is turning now. */
  readonly turning?: boolean;
  /** The globe can turn at all (no reduced motion): the legend says so. */
  readonly canTurn?: boolean;
  readonly onPause?: (paused: boolean) => void;
  /** The globe's outer element, watched so the turn pauses while it is off screen. */
  readonly rootRef?: RefObject<HTMLDivElement | null>;
  /** The globe is off screen: its flows pause, as a flow field's do. */
  readonly offscreen?: boolean;
}

/** The globe for a given land and turn, with no state of its own: for tests and stories. */
export function DottedGlobeView({
  canTurn = false,
  centre: base,
  flows = [],
  formatValue = compact,
  label,
  land,
  motion = "auto",
  offscreen = false,
  onPause,
  rootRef,
  places,
  turn = 0,
  turning = false,
  valueWord = "value",
}: DottedGlobeViewProps) {
  const labelsRef = useRef<HTMLDivElement>(null);
  useLabelClamp(labelsRef);
  const largest = Math.max(0, ...places.map((place) => place.value ?? 0));
  const centre = { lon: base.lon + turn, lat: base.lat };
  const projected = places.map((place) => ({
    place,
    point: projectGlobe(place.lon, place.lat, centre, RADIUS),
    radius: place.kind === undefined ? bubbleRadius(place.value ?? 0, largest, MAX_BUBBLE) : 0,
  }));
  // The larger bubbles first, so a small one is never hidden under a large one.
  const bubbles = projected
    .filter((entry) => entry.point.visible && entry.radius > 0)
    .sort((a, b) => b.radius - a.radius);
  const marks = projected.filter((entry) => entry.point.visible && entry.place.kind !== undefined);
  const byId = new Map(places.map((place) => [place.id, place]));
  const endOf = (end: GlobeFlowEnd) => (typeof end === "string" ? byId.get(end) : end);
  const drawnFlows = flows.flatMap((flow, index) => {
    const from = endOf(flow.from);
    const to = endOf(flow.to);
    if (from === undefined || to === undefined) return [];
    const forward = flow.direction !== "return";
    const arc = globeArcPath(forward ? from : to, forward ? to : from, centre, RADIUS);
    return arc === undefined ? [] : [{ arc, flow, key: index }];
  });
  const ranked = places
    .filter((place) => (place.value ?? 0) > 0)
    .map((place) => ({ name: place.name, value: place.value ?? 0 }));
  const tip = (place: GlobePlace) =>
    dataTip(
      place.name,
      ...(place.value === undefined ? [] : [`*${formatValue(place.value)}* ${valueWord}`]),
      ...(place.detail === undefined ? [] : [place.detail]),
    );
  const legend = (
    <p className="sc-globe-legend">
      <span className="sc-globe-legend-key">
        <svg aria-hidden={true} height="12" viewBox="0 0 12 12" width="12">
          <circle className="sc-globe-bubble" cx="6" cy="6" r="5" />
        </svg>
        Bubble: {valueWord}, by area
      </span>
      <span>
        {canTurn ? "Turns slowly and pauses under the pointer · " : ""}
        {`${places.length} places`}
      </span>
    </p>
  );

  if (land.kind === "failed") {
    return (
      <div className="sc-globe" data-globe-fallback="">
        <p className="small m-0 text-ink-muted">
          The globe could not load; the same places, ranked:
        </p>
        <RankedBars rows={ranked} />
        {legend}
      </div>
    );
  }

  const half = SIZE / 2;
  const at = (x: number, y: number) => ({
    left: `${((100 * (x + half)) / SIZE).toFixed(2)}%`,
    top: `${((100 * (y + half)) / SIZE).toFixed(2)}%`,
  });
  const r1 = (value: number) => Math.round(value * 10) / 10;
  return (
    <div className="sc-globe" ref={rootRef}>
      <div
        className="sc-globe-stage"
        data-turning={turning}
        onBlur={() => onPause?.(false)}
        onFocus={() => onPause?.(true)}
        onPointerEnter={() => onPause?.(true)}
        onPointerLeave={() => onPause?.(false)}
      >
        <svg
          aria-label={label}
          className="sc-globe-svg"
          role="img"
          viewBox={`${-half} ${-half} ${SIZE} ${SIZE}`}
        >
          <circle className="sc-globe-halo" r={RADIUS + 14} />
          <circle className="sc-globe-sphere" r={RADIUS} />
          {graticulePaths(centre, RADIUS).map((path, index) => (
            <path className="sc-globe-graticule" d={path} key={index} />
          ))}
          {land.kind === "ready" ? (
            <path className="sc-globe-land" d={globeDotsPath(land.dots, centre, RADIUS)} />
          ) : null}
          {bubbles.map(({ place, point, radius }) => (
            <g data-place={place.id} key={place.id} style={bubbleStyle(place)}>
              <circle
                className="sc-globe-bubble"
                cx={r1(point.x)}
                cy={r1(point.y)}
                r={r1(radius)}
              />
              <circle
                className="sc-globe-bubble-centre"
                cx={r1(point.x)}
                cy={r1(point.y)}
                r={1.5}
              />
            </g>
          ))}
          {drawnFlows.length === 0 ? null : (
            <g
              className="sc-flow-field sc-globe-flows"
              data-motion={canTurn && motion !== "reduced" ? "auto" : "reduced"}
              data-offscreen={offscreen}
            >
              {drawnFlows.map(({ arc, flow, key }) => (
                <FlowPath
                  d={arc.d}
                  direction={flow.direction ?? "forward"}
                  key={key}
                  state={flow.state ?? "info"}
                  {...(flow.pulses === undefined ? {} : { pulses: flow.pulses })}
                  {...(flow.pace === undefined ? {} : { pace: flow.pace })}
                  {...(flow.held === undefined ? {} : { held: flow.held })}
                  {...(flow.className === undefined ? {} : { className: flow.className })}
                  {...(flow.arrival !== false && arc.end.visible ? { arrival: arc.end } : {})}
                />
              ))}
            </g>
          )}
          {marks.map(({ place, point }) => (
            <g
              data-place={place.id}
              key={place.id}
              transform={`translate(${r1(point.x)} ${r1(point.y)})`}
            >
              <PlaceMark
                kind={place.kind ?? "edge"}
                size={MARK_SIZE}
                state={place.state ?? "none"}
              />
            </g>
          ))}
        </svg>
        <div className="sc-globe-labels" ref={labelsRef}>
          {projected
            .filter(
              ({ place, point, radius }) =>
                point.visible && (radius > 0 || place.kind !== undefined),
            )
            .map(({ place, point, radius }) => {
              const offset = place.kind === undefined ? radius : MARK_SIZE + 2;
              // Towards the globe's right edge the words go to the left, so they stay inside it.
              const side =
                place.labelSide === "left" || place.labelSide === "right"
                  ? place.labelSide
                  : point.x > RADIUS * 0.35
                    ? "left"
                    : "right";
              return (
                <span
                  className="sc-globe-label"
                  data-code={place.id}
                  data-labelled={place.labelled !== false}
                  data-side={side}
                  key={place.id}
                  style={at(side === "left" ? point.x - offset : point.x + offset, point.y)}
                  {...tip(place)}
                >
                  <b>{place.id}</b>
                  {place.value === undefined ? null : ` ${formatValue(place.value)}`}
                </span>
              );
            })}
        </div>
      </div>
      <ul className="sr-only">
        {places.map((place) => (
          <li key={place.id}>
            {place.name}
            {place.value === undefined ? "" : `: ${formatValue(place.value)} ${valueWord}`}
          </li>
        ))}
      </ul>
      {legend}
    </div>
  );
}

/** A bubble's colour: its health when it needs a look, else its own colour, else the default. */
function bubbleStyle(place: GlobePlace): CSSProperties | undefined {
  const colour =
    place.state === "warn" || place.state === "crit"
      ? stateColour(place.state)
      : themeColourValue(place.bubbleColour);
  return colour === undefined ? undefined : { ["--sc-globe-bubble" as string]: colour };
}

/** The dotted globe with its land loading and its slow turn. */
export function DottedGlobe(props: DottedGlobeProps) {
  const land = useGlobeLand();
  const reducedSetting = useReducedMotion();
  const reduced = reducedSetting || props.motion === "reduced";
  const visible = useTabVisible();
  // The turn pauses while the globe is scrolled off screen, as the flows do.
  const rootRef = useRef<HTMLDivElement>(null);
  const offscreen = useOffscreen(rootRef);
  const [paused, setPaused] = useState(false);
  const turning = !reduced && visible && !offscreen && !paused && land.kind === "ready";
  const turn = useTurn(turning);
  return (
    <DottedGlobeView
      {...props}
      canTurn={!reduced}
      land={land}
      offscreen={offscreen}
      onPause={setPaused}
      rootRef={rootRef}
      turn={reduced ? 0 : turn}
      turning={turning}
    />
  );
}
