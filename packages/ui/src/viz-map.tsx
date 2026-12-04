import type { CSSProperties, ReactNode } from "react";
import { stateColour, type MarkState } from "./chart-series.ts";
import { dataTip } from "./data-tip.tsx";
import { FlowField, FlowLink } from "./flow-field.tsx";
import { PlaceMap, type MapHub, type MapPlace } from "./place-map.tsx";
import { WORLD_DOTS } from "./world-dots.ts";

export type { MapPlace } from "./place-map.tsx";

/**
 * Place and sequence.
 *
 * Flow is information, so it moves in blue; a flow into something degraded turns yellow. Motion
 * stops under reduced motion. Labels are HTML over the drawing so they stay legible.
 */

const ROWS = [...new Set(WORLD_DOTS.map((dot) => dot.y))].sort((a, b) => b - a);

/** Latitude and longitude to the map's own units, row by row as the ops map does. */
export function projectToMap(lat: number, lon: number): { x: number; y: number } {
  const row = Math.min(ROWS.length - 1, Math.max(0, (lat + 56.2) / 2.18));
  const floor = Math.floor(row);
  const south = ROWS[floor] ?? 0;
  const north = ROWS[Math.min(ROWS.length - 1, floor + 1)] ?? south;
  return { x: 281.8 + 1.4167 * lon, y: south + (north - south) * (row - floor) };
}

/** Props for {@link WorldMap}. */
export interface WorldMapProps {
  readonly places: readonly MapPlace[];
  /** Where every flow goes. */
  readonly hub: MapHub;
  /** Codes beside the marks (hidden under 640px). Default true. */
  readonly labels?: boolean;
  /** Draw the moving flows. Default true. */
  readonly flows?: boolean;
  readonly label?: string;
}

/**
 * The dotted world with a mark per place and a flow from each to the hub: {@link PlaceMap} with no
 * source node. Kept for apps that used it; new pages use `PlaceMap`.
 */
export function WorldMap({ flows = true, hub, label, labels = true, places }: WorldMapProps) {
  return (
    <PlaceMap
      flows={flows}
      hub={hub}
      labels={labels}
      places={places}
      {...(label === undefined ? {} : { label })}
    />
  );
}

const STATE_WORDS: Readonly<Record<MarkState, string>> = {
  good: "Healthy",
  warn: "Degraded: slower than target",
  crit: "Down",
  none: "No data",
};

/** One station of a {@link StationChain}. */
export interface Station {
  /** A Phosphor icon at 22px, `aria-hidden`. */
  readonly icon: ReactNode;
  readonly name: string;
  readonly role: string;
  readonly figure: string;
  readonly state: MarkState;
  /** The state in words for the hover, when the health words do not fit (a step that waits for a person). */
  readonly stateWord?: string;
  /** The link into this station: moving blue, moving yellow, or still. The first has none. */
  readonly beam?: "info" | "warn" | "off";
}

/**
 * A flow as a chain of stations, source to serving. The state sits on each station's icon, so its
 * name has the line to itself; beams between stations move while things flow.
 */
export function StationChain({
  label = "Flow from source to serving",
  stations,
}: {
  readonly stations: readonly Station[];
  readonly label?: string;
}) {
  return (
    <ol
      aria-label={label}
      className="sc-chain"
      style={{ "--sc-chain-count": stations.length } as CSSProperties}
    >
      {stations.map((station, index) => (
        <li
          key={station.name}
          {...dataTip(station.name, station.stateWord ?? STATE_WORDS[station.state], station.role)}
          role={undefined}
        >
          {index > 0 ? (
            <span aria-hidden={true} className="sc-beam">
              <FlowField height={8} label="" stretch={true} width={100}>
                <FlowLink
                  arrival={false}
                  from={{ x: 0, y: 4 }}
                  pace="steady"
                  pulses={station.beam === "off" ? 0 : 1}
                  shape="beam"
                  state={
                    station.beam === "warn" ? "warn" : station.beam === "off" ? "neutral" : "info"
                  }
                  to={{ x: 100, y: 4 }}
                />
              </FlowField>
            </span>
          ) : null}
          <span className="sc-station">
            {station.icon}
            <span className="sc-station-dot" style={{ background: stateColour(station.state) }} />
          </span>
          <b>{station.name}</b>
          <span className="sc-chain-role">{station.role}</span>
          <span className="sc-chain-fig">{station.figure}</span>
        </li>
      ))}
    </ol>
  );
}

/** Props for {@link IntakeRing}. */
export interface IntakeRingProps {
  /** The figure in the centre: "1.42M". */
  readonly figure: string;
  readonly caption: string;
  /** The accepted share, written: "99.3% accepted". */
  readonly shareText: string;
  /** The set-aside share, 0 to 1. Drawn at least 2 degrees long so it always shows. */
  readonly aside: number;
}

/** What came in, as a ring: accepted in blue, set aside in yellow. */
export function IntakeRing({ aside, caption, figure, shareText }: IntakeRingProps) {
  const size = 168;
  const radius = 70;
  const stroke = 14;
  const circumference = 2 * Math.PI * radius;
  const share = Math.max(aside, 2 / 360);
  const accepted = (1 - share) * circumference;
  const setAside = share * circumference;
  return (
    <div className="sc-ring" style={{ width: size, height: size }}>
      <svg
        aria-label={`${figure} ${caption}, ${shareText}`}
        height={size}
        role="img"
        viewBox={`0 0 ${size} ${size}`}
        width={size}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={radius}
          stroke="var(--info)"
          strokeDasharray={`${(accepted - 2).toFixed(2)} ${(circumference - accepted + 2).toFixed(2)}`}
          strokeDashoffset={(-(setAside / 2) - 1).toFixed(2)}
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          fill="none"
          r={radius}
          stroke="var(--data-warning)"
          strokeDasharray={`${setAside.toFixed(2)} ${(circumference - setAside).toFixed(2)}`}
          strokeDashoffset={(setAside / 2).toFixed(2)}
          strokeWidth={stroke}
        />
      </svg>
      <div className="sc-ring-c sc-big">
        <b>{figure}</b>
        <span>{caption}</span>
        <span>{shareText}</span>
      </div>
    </div>
  );
}
