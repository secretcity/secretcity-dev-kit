import { type ReactNode } from "react";
import {
  AbsentBadge,
  DonutChart,
  HealthBadge,
  healthOfMark,
  seriesColour,
  type MarkState,
} from "@secretcity/ui";

/**
 * Small pieces the pattern pages share: a card with a heading and a state badge.
 * The visual components themselves live in `@secretcity/ui`.
 */

/** Props for {@link PatternCard}. */
export interface PatternCardProps {
  readonly title: string;
  /** One muted line under the title: what the card shows and over what period. */
  readonly sub?: ReactNode;
  /** The heading row's right end: a link, a count. */
  readonly right?: ReactNode;
  /** No padding: the body runs to the card's edges (a table, status lines). */
  readonly flush?: boolean;
  readonly id?: string;
  readonly className?: string;
  readonly children: ReactNode;
}

/** A card with a heading row: the pattern pages' one container. */
export function PatternCard({
  children,
  className,
  flush = false,
  id,
  right,
  sub,
  title,
}: PatternCardProps) {
  return (
    <div
      className={`sc-card${flush ? " sc-flush" : ""}${className ? ` ${className}` : ""}`}
      id={id}
    >
      <div className="sc-card-h">
        <div>
          <h2>{title}</h2>
          {sub ? <p>{sub}</p> : null}
        </div>
        {right ? <div className="flex flex-wrap items-center gap-2">{right}</div> : null}
      </div>
      {children}
    </div>
  );
}

/** A mark state as its badge: health, or the outline for no data. */
export function StateBadge({
  label,
  state,
}: {
  readonly state: MarkState;
  readonly label?: string;
}) {
  if (state === "none") return <AbsentBadge>{label ?? "No data"}</AbsentBadge>;
  return <HealthBadge health={healthOfMark(state)} {...(label ? { label } : {})} />;
}

/** The row above a pattern page's content: controls on the right, a note on the left. */
export function PageTools({
  children,
  note,
}: {
  readonly children?: ReactNode;
  readonly note?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="small text-ink-muted">{note}</span>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

/** Requests by service as a donut: four services and Other. */
export function ShareDonut() {
  return (
    <DonutChart
      caption="requests"
      slices={[
        { name: "Service A", value: 412, colour: seriesColour(0) },
        { name: "Service B", value: 268, colour: seriesColour(1) },
        { name: "Service C", value: 198, colour: seriesColour(2) },
        { name: "Service J", value: 141, colour: seriesColour(3) },
        { name: "Other", value: 383, colour: "var(--data-other)" },
      ]}
      total="1.40M"
      unit="k"
    />
  );
}
