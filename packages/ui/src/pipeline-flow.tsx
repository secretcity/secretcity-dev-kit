import type { CSSProperties, ReactNode } from "react";
import { stateColour, type MarkState } from "./chart-series.ts";
import { dataTip } from "./data-tip.tsx";
import { FlowField, FlowLink, pulsesForShare, type FlowPoint } from "./flow-field.tsx";

/**
 * The pipeline hero: sources on the left, each flowing into an intake ring by its share of the
 * volume; the ring's accepted share runs on to a store and a serving station, and the set-aside
 * share drops below the ring; the served station fans out to the consumers on the right. From
 * 1000px of its own width it is one drawing of five columns; narrower, the same blocks stack with
 * short beams between them.
 *
 * Ported from the secretcity ops records hero: the same design box, points, ring, glyphs and
 * comets by share. Status cards are the kit's `dataTip` popovers.
 */

/** The design box of the wide layout; only the drawing scales, the words keep their sizes. */
export const PIPELINE_WIDTH = 1290;
export const PIPELINE_HEIGHT = 460;
const MIDDLE = 230;
const SOURCE_WIDTH = 300;
const SOURCE_FIRST = 56;
const SOURCE_STEP = 70;
const CONSUMER_LEFT = 1044;
const CONSUMER_FIRST = 128;
const CONSUMER_STEP = 84;
const RING = { x: 530, y: MIDDLE, r: 78, stroke: 12 } as const;
const RING_BOX = 2 * (RING.r + RING.stroke);
const KEPT = { x: 772, y: MIDDLE } as const;
const SERVED = { x: 948, y: MIDDLE, r: 48 } as const;
const STACK_BOX = { width: 124, height: 104 } as const;
const LENS_BOX = 2 * (SERVED.r + 4);
const STATION_TEXT_Y = MIDDLE + 62;
const INTAKE_HEADING_Y = RING.y - RING.r - RING.stroke - 34;
const SET_ASIDE_FROM: FlowPoint = { x: RING.x, y: RING.y + RING.r + RING.stroke / 2 + 4 };
const SET_ASIDE_TO: FlowPoint = { x: RING.x, y: 366 };
const SET_ASIDE_TEXT_Y = 372;
/** The most sources and consumers the wide layout has room for. */
export const PIPELINE_MAX_SOURCES = 6;
export const PIPELINE_MAX_CONSUMERS = 4;

const sourceY = (index: number) => SOURCE_FIRST + SOURCE_STEP * index;
const consumerY = (index: number) => CONSUMER_FIRST + CONSUMER_STEP * index;

/** Where source `index` of `count` meets the ring: one inlet each, spread about the centre line. */
export function ringInlet(index: number, count: number): FlowPoint {
  const spread = 19;
  return {
    x: RING.x - RING.r - RING.stroke / 2 - 8,
    y: RING.y + (index - (count - 1) / 2) * spread,
  };
}
const sourceOutlet = (index: number): FlowPoint => ({ x: SOURCE_WIDTH + 8, y: sourceY(index) });
const consumerInlet = (index: number): FlowPoint => ({
  x: CONSUMER_LEFT - 10,
  y: consumerY(index),
});
const RING_TO_KEPT = {
  from: { x: RING.x + RING.r + RING.stroke / 2 + 6, y: MIDDLE },
  to: { x: KEPT.x - STACK_BOX.width / 2 - 6, y: MIDDLE },
} as const;
const KEPT_TO_SERVED = {
  from: { x: KEPT.x + STACK_BOX.width / 2 + 6, y: MIDDLE },
  to: { x: SERVED.x - SERVED.r - 8, y: MIDDLE },
} as const;
const FAN_FROM: FlowPoint = { x: SERVED.x + SERVED.r + 6, y: MIDDLE };

/** One node of the source or consumer column. */
export interface PipelineNode {
  readonly id: string;
  readonly name: string;
  /** The muted line under the name: "last item 9 s ago". */
  readonly sub?: ReactNode;
  /** The figure at the right: "96k". Consumers usually have none. */
  readonly figure?: string;
  /** The volume, for the comet count against the largest source. */
  readonly value?: number;
  readonly state: MarkState;
  /** The state's word, shown beside the figure when the node needs a look ("Slow"). */
  readonly word?: string;
  /** The subject's icon, 16px, decorative. */
  readonly icon?: ReactNode;
  /** Inactive but real: drawn muted with a held rail and a hollow dot; `sub` says what it waits for. */
  readonly inactive?: boolean;
  /** The comets run at the fast pace. */
  readonly fast?: boolean;
}

/** A station's three lines. */
export interface PipelineStation {
  readonly heading: string;
  readonly title: ReactNode;
  readonly sub: ReactNode;
}

/** Props for {@link PipelineFlow}. */
export interface PipelineFlowProps {
  /** The whole flow in a sentence, read out in place of the drawing. */
  readonly label: string;
  readonly sources: readonly PipelineNode[];
  readonly consumers: readonly PipelineNode[];
  readonly sourcesHeading?: string;
  readonly consumersHeading?: string;
  readonly intake: {
    readonly heading: string;
    /** The figure in the ring: "1.42M". */
    readonly figure: string;
    readonly caption: string;
    /** The accepted share as words ("99.3% accepted"), or null with nothing received. */
    readonly accepted: string | null;
    /** The share set aside, 0 to 1: the warning arc at the top of the ring. */
    readonly setAsideShare: number;
    /** The words under the set-aside drop: "9.9k set aside". */
    readonly setAsideTitle: string;
    readonly setAsideNote: string;
  };
  /** The store after the ring, drawn as a stack of sheets. */
  readonly kept: PipelineStation;
  /** The serving station, drawn as a lens. */
  readonly served: PipelineStation;
  readonly motion?: "auto" | "reduced";
}

const STATE_WORDS: Readonly<Record<MarkState, string>> = {
  good: "Healthy",
  warn: "Slow",
  crit: "Down",
  none: "No data",
};

/** The set-aside arc is drawn at least this long (in hundredths of the ring), so it always shows. */
const MIN_ARC = 100 * (2 / 360);

/** The intake ring: the accepted share in blue, the set-aside arc in yellow at its top. */
function PipelineRing({
  accepted,
  caption,
  figure,
  setAsideShare,
}: Pick<PipelineFlowProps["intake"], "accepted" | "caption" | "figure" | "setAsideShare">) {
  const arc = setAsideShare > 0 ? Math.max(MIN_ARC, Math.min(100, setAsideShare * 100)) : 0;
  const centre = RING_BOX / 2;
  return (
    <div className="sc-pipe-ring">
      <svg
        aria-hidden={true}
        className="sc-pipe-ring-glyph"
        focusable="false"
        viewBox={`0 0 ${RING_BOX} ${RING_BOX}`}
      >
        <g transform={`rotate(-90 ${centre} ${centre})`}>
          <circle
            className="sc-pipe-ring-track"
            cx={centre}
            cy={centre}
            data-empty={accepted === null}
            pathLength={100}
            r={RING.r}
            strokeWidth={RING.stroke}
          />
          {arc > 0 ? (
            <circle
              className="sc-pipe-ring-arc"
              cx={centre}
              cy={centre}
              pathLength={100}
              r={RING.r}
              strokeDasharray={`${arc} ${100 - arc}`}
              strokeDashoffset={arc / 2}
              strokeWidth={RING.stroke}
            />
          ) : null}
        </g>
      </svg>
      <p className="sc-pipe-ring-text">
        <span className="sc-pipe-ring-figure">{figure}</span>
        <span className="sc-pipe-ring-caption">{caption}</span>
        {accepted === null ? null : <span className="sc-pipe-ring-caption">{accepted}</span>}
      </p>
    </div>
  );
}

/** The stack glyph: four sheets, the top one filled. */
function StackGlyph() {
  const { height, width } = STACK_BOX;
  const mid = width / 2;
  const sheet = (y: number) => `M4 ${y} L${mid} ${y - 22} L${width - 4} ${y} L${mid} ${y + 22} Z`;
  return (
    <svg
      aria-hidden={true}
      className="sc-pipe-glyph sc-pipe-glyph-stack"
      focusable="false"
      viewBox={`0 0 ${width} ${height}`}
    >
      {[70, 58, 46].map((y) => (
        <path className="sc-pipe-glyph-sheet" d={sheet(y)} key={y} />
      ))}
      <path className="sc-pipe-glyph-sheet" d={sheet(28)} data-top="true" />
    </svg>
  );
}

/** The lens glyph: a ring with a magnifier inside. */
function LensGlyph() {
  const centre = LENS_BOX / 2;
  return (
    <svg
      aria-hidden={true}
      className="sc-pipe-glyph sc-pipe-glyph-lens"
      focusable="false"
      viewBox={`0 0 ${LENS_BOX} ${LENS_BOX}`}
    >
      <circle className="sc-pipe-glyph-outline" cx={centre} cy={centre} r={SERVED.r} />
      <circle className="sc-pipe-glyph-line" cx={centre - 4} cy={centre - 4} r={15} />
      <path
        className="sc-pipe-glyph-line"
        d={`M${centre + 7} ${centre + 7} L${centre + 20} ${centre + 20}`}
      />
    </svg>
  );
}

function At({
  children,
  className,
  x,
  y,
}: {
  readonly x: number;
  readonly y: number;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      className={`sc-pipe-at ${className}`}
      style={{ "--sc-pipe-x": x, "--sc-pipe-y": y } as CSSProperties}
    >
      {children}
    </div>
  );
}

/** A short vertical beam between stacked blocks, on the narrow layout only. */
function StackBeam({
  held = false,
  motion,
}: {
  readonly held?: boolean;
  readonly motion: "auto" | "reduced";
}) {
  return (
    <div aria-hidden={true} className="sc-pipe-beam">
      <FlowField height={36} label="" motion={motion} width={16}>
        <FlowLink
          from={{ x: 8, y: 2 }}
          held={held}
          pulses={1}
          shape="beam"
          state="info"
          to={{ x: 8, y: 32 }}
        />
      </FlowField>
    </div>
  );
}

function Station({
  glyph,
  place,
  station,
}: {
  readonly glyph: ReactNode;
  readonly place: "kept" | "served";
  readonly station: PipelineStation;
}) {
  return (
    <div className="sc-pipe-station" data-place={place}>
      <div className="sc-pipe-station-glyph">{glyph}</div>
      <div className="sc-pipe-station-text">
        <h3 className="sc-pipe-heading">{station.heading}</h3>
        <p className="sc-pipe-station-title">{station.title}</p>
        <p className="sc-pipe-station-sub">{station.sub}</p>
      </div>
    </div>
  );
}

function Node({
  node,
  side,
  y,
}: {
  readonly node: PipelineNode;
  readonly side: "source" | "consumer";
  readonly y: number;
}) {
  const inactive = node.inactive === true;
  const attention = !inactive && (node.state === "warn" || node.state === "crit");
  const word = inactive ? "Inactive" : (node.word ?? STATE_WORDS[node.state]);
  return (
    <li
      className="sc-pipe-node"
      data-inactive={inactive}
      data-side={side}
      style={{ "--sc-pipe-y": y } as CSSProperties}
      {...dataTip(node.name, word, ...(node.figure === undefined ? [] : [`*${node.figure}*`]))}
      role={undefined}
    >
      {node.icon === undefined ? null : (
        <span aria-hidden={true} className="sc-pipe-node-icon" data-attention={attention}>
          {node.icon}
        </span>
      )}
      <span className="sc-pipe-node-text">
        <span className="sc-pipe-node-name">{node.name}</span>
        {node.sub === undefined ? null : <span className="sc-pipe-node-sub">{node.sub}</span>}
      </span>
      {node.figure === undefined || inactive ? null : (
        <span className="sc-pipe-node-figure">{node.figure}</span>
      )}
      {attention ? (
        <span className="sc-pipe-node-word">{word}</span>
      ) : (
        <span className="sr-only">{`, ${word}`}</span>
      )}
      <span
        aria-hidden={true}
        className="sc-pipe-dot"
        data-hollow={inactive || node.state === "none"}
        style={inactive ? undefined : { background: stateColour(node.state) }}
      />
    </li>
  );
}

/** The pipeline hero: sources, intake ring, store, serving and consumers, joined by flows. */
export function PipelineFlow({
  consumers: allConsumers,
  consumersHeading = "Who uses it",
  intake,
  kept,
  label,
  motion = "auto",
  served,
  sources: allSources,
  sourcesHeading = "Where it comes from",
}: PipelineFlowProps) {
  const sources = allSources.slice(0, PIPELINE_MAX_SOURCES);
  const consumers = allConsumers.slice(0, PIPELINE_MAX_CONSUMERS);
  const largest = Math.max(0, ...sources.map((source) => source.value ?? 0));
  const flowing = intake.accepted !== null;
  const live = sources.some((source) => source.inactive !== true);
  return (
    <div className="sc-pipe">
      <p className="sr-only">{label}</p>
      <div className="sc-pipe-stage">
        <div aria-hidden={true} className="sc-pipe-links">
          <FlowField height={PIPELINE_HEIGHT} label="" motion={motion} width={PIPELINE_WIDTH}>
            {sources.map((source, index) => (
              <FlowLink
                from={sourceOutlet(index)}
                held={source.inactive === true}
                key={source.id}
                pace={source.fast === true ? "fast" : "steady"}
                pulses={pulsesForShare(source.value ?? 0, largest)}
                shape="arc"
                state={source.state === "warn" || source.state === "crit" ? "warn" : "info"}
                to={ringInlet(index, sources.length)}
              />
            ))}
            <FlowLink
              {...RING_TO_KEPT}
              held={!flowing}
              pace="fast"
              pulses={3}
              shape="beam"
              state="info"
            />
            <FlowLink {...KEPT_TO_SERVED} held={!flowing} pulses={2} shape="beam" state="info" />
            <FlowLink
              from={SET_ASIDE_FROM}
              held={intake.setAsideShare <= 0}
              pace="slow"
              pulses={1}
              shape="beam"
              state="warn"
              to={SET_ASIDE_TO}
            />
            {consumers.map((consumer, index) => (
              <FlowLink
                from={FAN_FROM}
                held={consumer.inactive === true}
                key={consumer.id}
                pace="slow"
                pulses={consumer.state === "none" ? 0 : 1}
                shape="arc"
                state={consumer.state === "warn" || consumer.state === "crit" ? "warn" : "info"}
                to={consumerInlet(index)}
              />
            ))}
          </FlowField>
        </div>
        <section className="sc-pipe-column" data-column="sources">
          <h3 className="sc-pipe-heading">{sourcesHeading}</h3>
          <ul className="sc-pipe-nodes">
            {sources.map((source, index) => (
              <Node key={source.id} node={source} side="source" y={sourceY(index)} />
            ))}
          </ul>
        </section>
        <StackBeam held={!live} motion={motion} />
        <div className="sc-pipe-middle">
          <section className="sc-pipe-intake">
            <At className="sc-pipe-intake-heading" x={RING.x} y={INTAKE_HEADING_Y}>
              <h3 className="sc-pipe-heading">{intake.heading}</h3>
            </At>
            <At className="sc-pipe-ring-place" x={RING.x} y={RING.y}>
              <PipelineRing
                accepted={intake.accepted}
                caption={intake.caption}
                figure={intake.figure}
                setAsideShare={intake.setAsideShare}
              />
            </At>
            <StackBeam held={intake.setAsideShare <= 0} motion={motion} />
            <At className="sc-pipe-set-aside" x={RING.x} y={SET_ASIDE_TEXT_Y}>
              <p className="sc-pipe-set-aside-title">
                <span
                  aria-hidden={true}
                  className="sc-pipe-dot"
                  style={{ background: stateColour(intake.setAsideShare > 0 ? "warn" : "none") }}
                />
                {intake.setAsideTitle}
              </p>
              <p className="sc-pipe-station-sub">{intake.setAsideNote}</p>
            </At>
          </section>
          <StackBeam held={!flowing} motion={motion} />
          <At className="sc-pipe-station-place" x={KEPT.x} y={STATION_TEXT_Y}>
            <Station glyph={<StackGlyph />} place="kept" station={kept} />
          </At>
          <StackBeam held={!flowing} motion={motion} />
          <At className="sc-pipe-station-place" x={SERVED.x} y={STATION_TEXT_Y}>
            <Station glyph={<LensGlyph />} place="served" station={served} />
          </At>
        </div>
        <StackBeam motion={motion} />
        <section
          className="sc-pipe-column"
          data-column="consumers"
          style={{ "--sc-pipe-x": CONSUMER_LEFT } as CSSProperties}
        >
          <h3 className="sc-pipe-heading">{consumersHeading}</h3>
          <ul className="sc-pipe-nodes">
            {consumers.map((consumer, index) => (
              <Node key={consumer.id} node={consumer} side="consumer" y={consumerY(index)} />
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
