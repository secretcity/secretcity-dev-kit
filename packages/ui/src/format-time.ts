import { formatDuration, THIN_SPACE } from "./format-value.ts";

/**
 * The one place times are formatted (docs/design-system.md, Standard forms). Every time is
 * Melbourne time on the 24-hour clock, whatever zone the browser or the Worker runs in.
 */
export const TIME_ZONE = "Australia/Melbourne";

/** How a time is written: how long ago, the clock time, or an open state's elapsed time and start. */
export type TimeForm = "ago" | "clock" | "since";

/** An instant: a `Date`, epoch milliseconds, or an ISO 8601 string. */
export type Instant = Date | number | string;

const PARTS = new Intl.DateTimeFormat("en-AU", {
  timeZone: TIME_ZONE,
  hourCycle: "h23",
  weekday: "short",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  timeZoneName: "short",
});

// Written out, because the locale's own short months are uneven ("July", "Sept").
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface MelbourneParts {
  readonly weekday: string;
  readonly year: string;
  readonly month: string;
  readonly day: string;
  readonly hour: string;
  readonly minute: string;
  readonly second: string;
  readonly zone: string;
}

function melbourneParts(date: Date): MelbourneParts {
  const found = new Map(PARTS.formatToParts(date).map((part) => [part.type, part.value]));
  const part = (type: Intl.DateTimeFormatPartTypes) => found.get(type) ?? "";
  return {
    weekday: part("weekday"),
    year: part("year"),
    month: MONTHS[Number(part("month")) - 1] ?? "",
    day: String(Number(part("day"))),
    hour: part("hour"),
    minute: part("minute"),
    second: part("second"),
    zone: part("timeZoneName"),
  };
}

/** Reads an instant; `null` when it is not a time. */
export function toDate(instant: Instant): Date | null {
  const date = instant instanceof Date ? instant : new Date(instant);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The clock form: the time alone for today in Melbourne (14:16), day and month added for another
 * day (12 Nov, 14:16), and the year too outside this year (12 Nov 2025, 14:16).
 */
export function formatClock(at: Date, now: Date): string {
  const then = melbourneParts(at);
  const today = melbourneParts(now);
  const clock = `${then.hour}:${then.minute}`;
  if (then.year === today.year && then.month === today.month && then.day === today.day) {
    return clock;
  }
  return then.year === today.year
    ? `${then.day} ${then.month}, ${clock}`
    : `${then.day} ${then.month} ${then.year}, ${clock}`;
}

/**
 * How long ago, for anything under 24 hours old: "just now" under a minute, then whole minutes
 * (3 min ago), then whole hours (5 h ago). From 24 hours on, and for a time ahead of the clock,
 * it is the clock form.
 */
export function formatAgo(at: Date, now: Date): string {
  const seconds = Math.floor((now.getTime() - at.getTime()) / 1000);
  if (seconds < 0 || seconds >= 86_400) return formatClock(at, now);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}${THIN_SPACE}min ago`;
  return `${Math.floor(seconds / 3600)}${THIN_SPACE}h ago`;
}

/** An open state: how long it has lasted and when it began, "2 min · since 14:16". */
export function formatSince(at: Date, now: Date): string {
  const seconds = Math.max(0, (now.getTime() - at.getTime()) / 1000);
  return `${formatDuration(seconds)} · since ${formatClock(at, now)}`;
}

/** The exact time, for the title: "Fri 13 Nov 2026, 14:16:05 AEDT". */
export function formatExact(at: Date): string {
  const then = melbourneParts(at);
  return `${then.weekday} ${then.day} ${then.month} ${then.year}, ${then.hour}:${then.minute}:${then.second} ${then.zone}`;
}

/** Writes a time in one of the three forms. */
export function formatTime(at: Date, now: Date, form: TimeForm): string {
  if (form === "clock") return formatClock(at, now);
  if (form === "since") return formatSince(at, now);
  return formatAgo(at, now);
}
