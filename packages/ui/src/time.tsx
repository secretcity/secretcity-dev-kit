import { useEffect, useState } from "react";
import { formatExact, formatTime, toDate, type Instant, type TimeForm } from "./format-time.ts";
import { NO_VALUE } from "./format-value.ts";

/** How often a time with no fixed clock is redrawn. */
const TICK_MS = 30_000;

/** The clock a time is read against: the fixed one, or one that ticks every half minute. */
function useClock(fixed: Instant | undefined): Date {
  const [ticked, setTicked] = useState(() => new Date());
  useEffect(() => {
    if (fixed !== undefined) return undefined;
    const timer = setInterval(() => setTicked(new Date()), TICK_MS);
    return () => clearInterval(timer);
  }, [fixed]);
  return (fixed === undefined ? null : toDate(fixed)) ?? ticked;
}

/** Props for {@link Time}. */
export interface TimeProps {
  /** The instant: a `Date`, epoch milliseconds or an ISO 8601 string. */
  readonly at: Instant;
  /**
   * `ago` (default): how long ago within a day ("3 min ago"), then the clock form. `clock`: the
   * clock time alone for today (14:16), day and month for another day. `since`: an open state's
   * elapsed time and start ("2 min · since 14:16").
   */
  readonly form?: TimeForm;
  /** The clock to read against, for a server render or a test. Default: now, redrawn every 30 s. */
  readonly now?: Instant;
}

/**
 * A time in its one form, always Melbourne time on the 24-hour clock, with the exact time in the
 * title. A length of time is not a `Time`: it is a `Duration`.
 */
export function Time({ at, form = "ago", now }: TimeProps) {
  const clock = useClock(now);
  const instant = toDate(at);
  if (instant === null) {
    return (
      <span className="whitespace-nowrap text-ink-muted" data-standard-form="time">
        {NO_VALUE}
      </span>
    );
  }
  return (
    <time
      className="whitespace-nowrap text-ink-muted tabular-nums"
      data-standard-form="time"
      dateTime={instant.toISOString()}
      title={formatExact(instant)}
    >
      {formatTime(instant, clock, form)}
    </time>
  );
}
