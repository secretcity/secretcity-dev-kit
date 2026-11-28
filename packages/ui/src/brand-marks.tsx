import { createContext, useContext, type ReactNode } from "react";
import { stateColour, type MarkState } from "./chart-series.ts";

/**
 * Brand marks: the one hook a theme package fills to put its own marks into the kit's frame and
 * hero visuals, without forking a component. It carries two things:
 *
 * - `lockup`: the node drawn in place of `ApplicationBrand` at the top of the app frame's sidebar
 *   and the site frame's top bar.
 * - `placeMarks`: a renderer per named place kind ("origin", "edge", or any kind a theme names),
 *   used by `DottedGlobe` and `PlaceMap` for every place of that kind.
 *
 * Anything left out falls back to the kit's neutral marks: the tile lockup, a diamond for kind
 * "origin" and a ringed dot for every other kind. The kit itself ships no theme's marks.
 */

/** What a place mark is given. It draws in SVG, centred on (0, 0), in the drawing's own units. */
export interface PlaceMarkProps {
  /** The place's kind, as the data names it: "origin", "edge", … */
  readonly kind: string;
  /** The place's health; `none` when it has no state of its own. */
  readonly state: MarkState;
  /** The mark's radius in the drawing's units: about 8 on the map and the globe. */
  readonly size: number;
}

/** Draws one place mark in SVG at (0, 0). */
export type PlaceMarkRenderer = (props: PlaceMarkProps) => ReactNode;

/** What a theme package supplies. Every field is optional. */
export interface BrandMarks {
  /** The header lockup of the app and site frames. Left out: the kit's `ApplicationBrand`. */
  readonly lockup?: ReactNode;
  /** Place marks by kind. A kind left out falls back to {@link NEUTRAL_PLACE_MARKS}. */
  readonly placeMarks?: Readonly<Record<string, PlaceMarkRenderer>>;
}

const BrandMarksContext = createContext<BrandMarks>({});

/** Props for {@link BrandMarksProvider}. */
export interface BrandMarksProviderProps {
  readonly marks: BrandMarks;
  readonly children: ReactNode;
}

/** Supplies a theme's marks to every frame and hero visual below it. Put it at the app's root. */
export function BrandMarksProvider({ children, marks }: BrandMarksProviderProps) {
  return <BrandMarksContext.Provider value={marks}>{children}</BrandMarksContext.Provider>;
}

/** The marks in force: what the nearest {@link BrandMarksProvider} gave, or none. */
export function useBrandMarks(): BrandMarks {
  return useContext(BrandMarksContext);
}

/** The state's corner dot, drawn only when the place needs a look. */
function StateDot({ size, state }: { readonly size: number; readonly state: MarkState }) {
  if (state !== "warn" && state !== "crit") return null;
  return (
    <circle
      className="sc-place-mark-state"
      cx={size * 0.75}
      cy={-size * 0.75}
      r={Math.max(2.5, size * 0.38)}
      style={{ fill: stateColour(state) }}
    />
  );
}

/** The kit's ringed dot: a ring in ink round a solid centre. */
export function RingedDotMark({ size, state }: PlaceMarkProps) {
  return (
    <g className="sc-place-mark" data-mark="ringed-dot">
      <circle className="sc-place-mark-halo" r={size + 1.5} />
      <circle className="sc-place-mark-ring" r={size} />
      <circle className="sc-place-mark-dot" r={size * 0.38} />
      <StateDot size={size} state={state} />
    </g>
  );
}

/** The kit's diamond: a solid square turned on its point, with a surface keyline. */
export function DiamondMark({ size, state }: PlaceMarkProps) {
  const r = size * 0.95;
  return (
    <g className="sc-place-mark" data-mark="diamond">
      <path className="sc-place-mark-diamond" d={`M0 ${-r} L${r} 0 L0 ${r} L${-r} 0 Z`} />
      <StateDot size={size} state={state} />
    </g>
  );
}

/** The kit's own place marks: a diamond for "origin"; every other kind is a ringed dot. */
export const NEUTRAL_PLACE_MARKS: Readonly<Record<string, PlaceMarkRenderer>> = {
  origin: DiamondMark,
  edge: RingedDotMark,
};

/** The renderer for a kind: the theme's, else the kit's, else the ringed dot. */
export function placeMarkFor(marks: BrandMarks, kind: string): PlaceMarkRenderer {
  return marks.placeMarks?.[kind] ?? NEUTRAL_PLACE_MARKS[kind] ?? RingedDotMark;
}

/** One place mark of `kind`, drawn by the theme's renderer when it has one. */
export function PlaceMark(props: PlaceMarkProps) {
  const Mark = placeMarkFor(useBrandMarks(), props.kind);
  return <g data-kind={props.kind}>{Mark(props)}</g>;
}
