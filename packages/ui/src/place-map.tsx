import { GlobeHemisphereWest } from "@phosphor-icons/react";
import type { CSSProperties, ReactNode } from "react";
import { PlaceMark } from "./brand-marks.tsx";
import { stateColour, type MarkState } from "./chart-series.ts";
import { dataTip } from "./data-tip.tsx";
import type { LabelSide } from "./dotted-globe.tsx";
import { FlowField, FlowLink, pulsesForShare, type FlowState } from "./flow-field.tsx";
import { WORLD_DOTS_PATH, worldOutlinePath, worldRows } from "./world-dots.ts";

/**
 * The place map: a dotted world with its coast drawn as a hairline, a source node at the left edge
 * where every flow starts, a mark at each place in the theme's mark for its kind, and flows from
 * the source to each place and on to a hub. Only the drawing scales; every word is HTML at its
 * real size, laid over it.
 *
 * Ported from the secretcity ops command-centre map: the same
 * sheet, world placing, projection by real coordinates, code placing clear of neighbours, arcs
 * from a node at the left, small ambient dots, and the kit's flows.
 */

/** The drawing's own sheet: every point is in these units. */
export const PLACE_MAP_WIDTH = 950;
export const PLACE_MAP_HEIGHT = 400;

/** Where the dotted world sits on the sheet: scaled and moved so the land is centred across it. */
const WORLD_SCALE = 1.375;
const WORLD_ORIGIN = { x: 93, y: 36 } as const;
const WORLD_TRANSFORM = `translate(${WORLD_ORIGIN.x} ${WORLD_ORIGIN.y}) scale(${WORLD_SCALE})`;
const WORLD_OUTLINE_PATH = worldOutlinePath();

/**
 * The dotted world's own geography, read off its dots: every row is 2.18 degrees of latitude, the
 * southmost at 56.2 south, and a degree of longitude is 1.4167 units east of the Greenwich line at
 * 281.8. The rows stand closer together towards the north, so a latitude's height is taken from
 * the rows themselves.
 */
const ROW_DEGREES = 2.18;
const SOUTHMOST_LATITUDE = -56.2;
const GREENWICH_X = 281.8;
const UNITS_PER_DEGREE = 1.4167;
const ROW_HEIGHTS: readonly number[] = worldRows().map((row) => row.y);

/** A point of the sheet. */
export interface MapPoint {
  readonly x: number;
  readonly y: number;
}

/** A latitude and longitude as a point of the sheet, on the dotted world. */
export function projectToSheet(lat: number, lon: number): MapPoint {
  const last = ROW_HEIGHTS.length - 1;
  const row = Math.min(last, Math.max(0, (lat - SOUTHMOST_LATITUDE) / ROW_DEGREES));
  const south = ROW_HEIGHTS[Math.floor(row)] ?? 0;
  const north = ROW_HEIGHTS[Math.min(last, Math.floor(row) + 1)] ?? south;
  const y = south + (north - south) * (row - Math.floor(row));
  return {
    x: Math.round(WORLD_ORIGIN.x + (GREENWICH_X + UNITS_PER_DEGREE * lon) * WORLD_SCALE),
    y: Math.round(WORLD_ORIGIN.y + y * WORLD_SCALE),
  };
}

/** The source node, at the left of the sheet: every flow from the source starts just above it. */
export const SOURCE_NODE: MapPoint = { x: 64, y: 120 };
const SOURCE_OUT: MapPoint = { x: SOURCE_NODE.x, y: SOURCE_NODE.y - 8 };

/** Where a place's code is written: beside it, above or below it, or not at all. */
export type CodeSide = "right" | "left" | "above" | "below" | "none";

interface Box {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

const MARK = 20;
const CODE_WIDTH = 46;
const CODE_HEIGHT = 20;
const markBox = (point: MapPoint): Box => ({
  x0: point.x - MARK / 2,
  y0: point.y - MARK / 2,
  x1: point.x + MARK / 2,
  y1: point.y + MARK / 2,
});

function codeBox(point: MapPoint, side: Exclude<CodeSide, "none">): Box {
  const half = MARK / 2;
  if (side === "right") {
    return {
      x0: point.x + half,
      y0: point.y - half,
      x1: point.x + half + CODE_WIDTH,
      y1: point.y + half,
    };
  }
  if (side === "left") {
    return {
      x0: point.x - half - CODE_WIDTH,
      y0: point.y - half,
      x1: point.x - half,
      y1: point.y + half,
    };
  }
  if (side === "above") {
    return {
      x0: point.x - CODE_WIDTH / 2,
      y0: point.y - half - CODE_HEIGHT,
      x1: point.x + CODE_WIDTH / 2,
      y1: point.y - half,
    };
  }
  return {
    x0: point.x - CODE_WIDTH / 2,
    y0: point.y + half,
    x1: point.x + CODE_WIDTH / 2,
    y1: point.y + half + CODE_HEIGHT,
  };
}

const overlap = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Where each place's code goes, so no code covers another mark or another code. A mark that names
 * its side (`left` or `right`) keeps it, and the others place around it; west to east, each of the
 * rest takes the first side that is free (right, left, above, below). Where places stand too close,
 * a mark keeps no code on the drawing; its card and the screen reader still name it.
 */
export function codeSides(
  marks: readonly {
    readonly code: string;
    readonly point: MapPoint;
    readonly side?: LabelSide;
  }[],
): ReadonlyMap<string, CodeSide> {
  const drawn = marks.toSorted((a, b) => a.point.x - b.point.x || a.point.y - b.point.y);
  const taken: Box[] = [];
  const sides = new Map<string, CodeSide>();
  for (const { code, point, side } of drawn) {
    if (side === "left" || side === "right") {
      sides.set(code, side);
      taken.push(codeBox(point, side));
    }
  }
  for (const { code, point } of drawn) {
    if (sides.has(code)) continue;
    const others = drawn
      .filter((other) => other.code !== code)
      .map((other) => markBox(other.point));
    const side =
      (["right", "left", "above", "below"] as const).find((candidate) => {
        const box = codeBox(point, candidate);
        return ![...others, ...taken].some((used) => overlap(box, used));
      }) ?? "none";
    sides.set(code, side);
    if (side !== "none") taken.push(codeBox(point, side));
  }
  return sides;
}

/** A point as CSS percentages of the sheet's box. */
export function sheetPosition(point: MapPoint): { readonly left: string; readonly top: string } {
  return {
    left: `${((point.x / PLACE_MAP_WIDTH) * 100).toFixed(2)}%`,
    top: `${((point.y / PLACE_MAP_HEIGHT) * 100).toFixed(2)}%`,
  };
}

/** A place on the map with a flow from the source and on to the hub. */
export interface MapPlace {
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly state: MarkState;
  /** The flow, written: "4.1k/s". */
  readonly rate: string;
  /** The code written beside the mark; default the name's initials ("Region east" is "RE"). */
  readonly code?: string;
  /** The flow's size, for its comet count against the largest. */
  readonly value?: number;
  /** The place's kind, for its mark: default "edge". */
  readonly kind?: string;
  /** Which side of the mark its code sits: `auto` (default) takes the first free side. */
  readonly labelSide?: LabelSide;
}

/** Where every flow goes on from the places. */
export interface MapHub {
  readonly name: string;
  readonly lat: number;
  readonly lon: number;
  readonly detail: string;
  /** The hub's kind, for its mark: default "origin". */
  readonly kind?: string;
  /** Which side of the mark its name sits: `auto` (default) takes the first free side. */
  readonly labelSide?: LabelSide;
}

/** A figure under the source node. */
export interface MapSourceFigure {
  readonly label: string;
  readonly value: string;
  readonly state?: MarkState;
}

/** Where every flow starts: a node at the left edge with its figures. */
export interface MapSource {
  readonly name: string;
  /** The muted line under the name: "requests · last 24 hours". */
  readonly sub?: string;
  readonly figures?: readonly MapSourceFigure[];
  /** The node's icon at 32px; default a globe. */
  readonly icon?: ReactNode;
}

/** Props for {@link PlaceMap}. */
export interface PlaceMapProps {
  readonly places: readonly MapPlace[];
  /** Where every flow goes on to; left out, the places are the end of the flow. */
  readonly hub?: MapHub;
  /** Where every flow starts; left out, flows run only from the places to the hub. */
  readonly source?: MapSource;
  /** Small dots where the flow has been seen, without a mark of their own. */
  readonly ambient?: readonly { readonly lat: number; readonly lon: number }[];
  /** Codes beside the marks (from 640px of the map's width). Default true. */
  readonly labels?: boolean;
  /** Draw the flows. Default true. */
  readonly flows?: boolean;
  /** What the map shows, in a sentence, read out in place of the drawing. */
  readonly label?: string;
  /** `reduced` always shows the still picture. */
  readonly motion?: "auto" | "reduced";
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((word) => word !== "")
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("")
    .slice(0, 3);

/**
 * A place's flow colour: flow is information, so it moves in blue; a flow into a place that needs a
 * look takes the place's state.
 */
export function placeFlowState(state: MarkState): FlowState {
  if (state === "warn") return "warn";
  if (state === "crit") return "crit";
  if (state === "none") return "neutral";
  return "info";
}

const STATE_WORDS: Readonly<Record<MarkState, string>> = {
  good: "Healthy",
  warn: "Degraded: slower than target",
  crit: "Down",
  none: "No data",
};

/** The place map: source, places and hub on a dotted world, joined by moving flows. */
export function PlaceMap({
  ambient = [],
  flows = true,
  hub,
  label,
  labels = true,
  motion = "auto",
  places,
  source,
}: PlaceMapProps) {
  const placed = places
    .map((place) => ({
      place,
      code: place.code ?? initials(place.name),
      point: projectToSheet(place.lat, place.lon),
    }))
    .toSorted((a, b) => a.point.x - b.point.x);
  const hubPoint = hub === undefined ? undefined : projectToSheet(hub.lat, hub.lon);
  const largest = Math.max(0, ...places.map((place) => place.value ?? 0));
  const sides = codeSides([
    ...placed.map(({ code, place, point }) => ({ code, point, side: place.labelSide ?? "auto" })),
    ...(hub === undefined || hubPoint === undefined
      ? []
      : [{ code: hub.name, point: hubPoint, side: hub.labelSide ?? "auto" }]),
  ]);
  const spoken =
    label ??
    [
      `Map of ${places.length} places`,
      source === undefined ? "" : `, with flows from ${source.name}`,
      hub === undefined ? "" : ` on to ${hub.name}`,
      ". ",
      places
        .filter((place) => place.state === "warn" || place.state === "crit")
        .map((place) => `${place.name} needs a look.`)
        .join(" "),
    ].join("");
  return (
    <div className="sc-placemap">
      {source === undefined ? null : (
        <p className="sc-placemap-source-line">
          <b>{source.name}</b>
          {source.sub === undefined ? null : <span>{source.sub}</span>}
          {(source.figures ?? []).map((figure) => (
            <span className="sc-placemap-figure" key={figure.label}>
              {figure.state === undefined ? null : (
                <i style={{ background: stateColour(figure.state) }} />
              )}
              <b>{figure.value}</b> {figure.label}
            </span>
          ))}
        </p>
      )}
      <div
        className="sc-placemap-sheet"
        style={{ aspectRatio: `${PLACE_MAP_WIDTH} / ${PLACE_MAP_HEIGHT}` }}
      >
        <FlowField height={PLACE_MAP_HEIGHT} label={spoken} motion={motion} width={PLACE_MAP_WIDTH}>
          <g data-map="world" transform={WORLD_TRANSFORM}>
            <path className="sc-placemap-outline" d={WORLD_OUTLINE_PATH} />
            <path className="sc-placemap-dots" d={WORLD_DOTS_PATH} />
          </g>
          <g className="sc-placemap-ambient">
            {ambient.map((dot) => {
              const point = projectToSheet(dot.lat, dot.lon);
              return <circle cx={point.x} cy={point.y} key={`${dot.lat},${dot.lon}`} r={2} />;
            })}
          </g>
          {flows && source !== undefined ? (
            <g data-flows="source">
              {placed.map(({ code, place, point }) => (
                <FlowLink
                  arrival={hub === undefined}
                  from={SOURCE_OUT}
                  key={code}
                  pulses={largest > 0 ? pulsesForShare(place.value ?? 0, largest) : 2}
                  shape="arc"
                  state={placeFlowState(place.state)}
                  to={point}
                />
              ))}
            </g>
          ) : null}
          {flows && hubPoint !== undefined ? (
            <g data-flows="hub">
              {placed.map(({ code, place, point }, index) => (
                <FlowLink
                  from={point}
                  key={code}
                  pace={place.state === "warn" ? "slow" : "steady"}
                  pulses={place.state === "crit" ? 0 : index % 2 === 0 ? 2 : 1}
                  shape="arc"
                  state={place.state === "warn" ? "warn" : "info"}
                  to={hubPoint}
                />
              ))}
            </g>
          ) : null}
          <g data-map="marks">
            {placed.map(({ code, place, point }) => (
              <g key={code} transform={`translate(${point.x} ${point.y})`}>
                <PlaceMark kind={place.kind ?? "edge"} size={7} state={place.state} />
              </g>
            ))}
            {hub === undefined || hubPoint === undefined ? null : (
              <g transform={`translate(${hubPoint.x} ${hubPoint.y})`}>
                <PlaceMark kind={hub.kind ?? "origin"} size={9} state="none" />
              </g>
            )}
          </g>
        </FlowField>
        {source === undefined ? null : (
          <>
            <span
              aria-hidden={true}
              className="sc-placemap-node"
              style={sheetPosition(SOURCE_NODE)}
            >
              {source.icon ?? <GlobeHemisphereWest />}
            </span>
            <div
              className="sc-placemap-source"
              style={{ top: `calc(${sheetPosition(SOURCE_NODE).top} + 34px)` }}
            >
              <b className="sc-placemap-source-name">{source.name}</b>
              {source.sub === undefined ? null : (
                <span className="small text-ink-muted">{source.sub}</span>
              )}
              {(source.figures ?? []).map((figure) => (
                <span className="sc-placemap-figure" key={figure.label}>
                  {figure.state === undefined ? null : (
                    <i style={{ background: stateColour(figure.state) }} />
                  )}
                  <b>{figure.value}</b>
                  <span>{figure.label}</span>
                </span>
              ))}
            </div>
          </>
        )}
        {placed.map(({ code, place, point }) => (
          <span
            className="sc-placemap-mark"
            data-code-side={labels ? (sides.get(code) ?? "none") : "none"}
            data-place={code}
            key={code}
            style={sheetPosition(point) as CSSProperties}
            {...dataTip(
              place.name,
              STATE_WORDS[place.state],
              hub === undefined
                ? `*${place.rate}*`
                : `*${place.rate}* to ${hub.name.toLowerCase()}`,
            )}
          >
            <span className="sc-placemap-code">{code}</span>
          </span>
        ))}
        {hub === undefined || hubPoint === undefined ? null : (
          <span
            className="sc-placemap-mark"
            data-code-side={labels ? (sides.get(hub.name) ?? "none") : "none"}
            data-place="hub"
            style={sheetPosition(hubPoint)}
            {...dataTip(hub.name, hub.detail)}
          >
            <span className="sc-placemap-code">{hub.name}</span>
          </span>
        )}
      </div>
    </div>
  );
}
