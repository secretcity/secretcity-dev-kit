import { useState, type ReactNode } from "react";
import { AbsentBadge, HealthBadge, healthOfMark, type MarkState } from "@secretcity/ui";

/**
 * Small pieces the pattern pages share: a card with a heading, a period switch and a state badge.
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
    <section
      aria-label={title}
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
    </section>
  );
}

const PERIODS = ["24 hours", "7 days", "30 days"] as const;

/** The period a surface shows. The sample data does not change with it; an app's would. */
export function PeriodSwitch({ initial = 0 }: { readonly initial?: number }) {
  const [chosen, setChosen] = useState(initial);
  return (
    <div aria-label="Period" className="inline-flex border border-line-strong" role="group">
      {PERIODS.map((period, index) => (
        <button
          aria-pressed={index === chosen}
          className={`small cursor-pointer border-0 px-3 py-1 ${
            index === chosen ? "bg-inverse text-on-inverse" : "bg-surface text-ink"
          }`}
          key={period}
          onClick={() => setChosen(index)}
          type="button"
        >
          {period}
        </button>
      ))}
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
