import { expect, test } from "vite-plus/test";
import {
  formatAgo,
  formatClock,
  formatExact,
  formatSince,
  formatTime,
  TIME_ZONE,
  toDate,
} from "./format-time.ts";

// Fixed clocks. Melbourne is UTC+11 on these dates (daylight time), so 03:16Z is 14:16 there.
const NOW = new Date("2026-11-13T03:18:05Z"); // Fri 13 Nov 2026, 14:18:05 AEDT
const at = (iso: string) => new Date(iso);

test("every time is Melbourne time, whatever zone the machine is in", () => {
  expect(TIME_ZONE).toBe("Australia/Melbourne");
  expect(formatClock(at("2026-11-13T03:16:00Z"), NOW)).toBe("14:16");
  // Standard time (UTC+10) in winter.
  const winter = new Date("2026-07-01T04:30:00Z");
  expect(formatClock(at("2026-07-01T04:16:00Z"), winter)).toBe("14:16");
});

test("clock: the time alone for today, on the 24-hour clock", () => {
  expect(formatClock(at("2026-11-12T13:00:00Z"), NOW)).toBe("00:00");
  expect(formatClock(at("2026-11-13T12:59:00Z"), NOW)).toBe("23:59");
  expect(formatClock(at("2026-11-12T22:05:00Z"), NOW)).toBe("09:05");
});

test("clock: today is Melbourne's day, not UTC's", () => {
  // 12:59Z on the 12th is 23:59 on the 12th in Melbourne: yesterday there, though less than a day ago.
  expect(formatClock(at("2026-11-12T12:59:00Z"), NOW)).toBe("12 Nov, 23:59");
});

test("clock: day and month for another day, and the year outside this year", () => {
  expect(formatClock(at("2026-11-12T03:16:00Z"), NOW)).toBe("12 Nov, 14:16");
  expect(formatClock(at("2026-03-02T22:00:00Z"), NOW)).toBe("3 Mar, 09:00");
  expect(formatClock(at("2025-11-12T03:16:00Z"), NOW)).toBe("12 Nov 2025, 14:16");
  // Tomorrow is another day too.
  expect(formatClock(at("2026-11-13T13:30:00Z"), NOW)).toBe("14 Nov, 00:30");
});

test("ago: just now under a minute, then whole minutes, then whole hours", () => {
  expect(formatAgo(at("2026-11-13T03:18:05Z"), NOW)).toBe("just now");
  expect(formatAgo(at("2026-11-13T03:17:06Z"), NOW)).toBe("just now");
  expect(formatAgo(at("2026-11-13T03:17:05Z"), NOW)).toBe("1 min ago");
  expect(formatAgo(at("2026-11-13T03:15:00Z"), NOW)).toBe("3 min ago");
  expect(formatAgo(at("2026-11-13T02:18:06Z"), NOW)).toBe("59 min ago");
  expect(formatAgo(at("2026-11-13T02:18:05Z"), NOW)).toBe("1 h ago");
  expect(formatAgo(at("2026-11-12T03:18:06Z"), NOW)).toBe("23 h ago");
});

test("ago: from 24 hours on it is the clock form with the day and month", () => {
  expect(formatAgo(at("2026-11-12T03:18:05Z"), NOW)).toBe("12 Nov, 14:18");
  expect(formatAgo(at("2026-11-01T03:18:05Z"), NOW)).toBe("1 Nov, 14:18");
});

test("ago: a time ahead of the clock is the clock form, never a negative age", () => {
  expect(formatAgo(at("2026-11-13T03:20:00Z"), NOW)).toBe("14:20");
});

test("since: an open state's elapsed time, then when it began", () => {
  expect(formatSince(at("2026-11-13T03:16:00Z"), NOW)).toBe("2 min · since 14:16");
  expect(formatSince(at("2026-11-13T03:16:37Z"), NOW)).toBe("88 s · since 14:16");
  expect(formatSince(at("2026-11-11T03:00:00Z"), NOW)).toBe("2 d · since 11 Nov, 14:00");
});

test("the exact time for the title names the day, the seconds and the zone", () => {
  expect(formatExact(at("2026-11-13T03:16:05Z"))).toBe("Fri 13 Nov 2026, 14:16:05 AEDT");
  expect(formatExact(at("2026-07-01T04:16:05Z"))).toBe("Wed 1 Jul 2026, 14:16:05 AEST");
});

test("formatTime picks the form", () => {
  const then = at("2026-11-13T03:15:00Z");
  expect(formatTime(then, NOW, "ago")).toBe("3 min ago");
  expect(formatTime(then, NOW, "clock")).toBe("14:15");
  expect(formatTime(then, NOW, "since")).toBe("3 min · since 14:15");
});

test("an instant is a Date, epoch milliseconds or an ISO string; anything else is not a time", () => {
  expect(toDate("2026-11-13T03:16:00Z")?.getTime()).toBe(Date.UTC(2026, 10, 13, 3, 16));
  expect(toDate(Date.UTC(2026, 10, 13, 3, 16))?.toISOString()).toBe("2026-11-13T03:16:00.000Z");
  expect(toDate("not a time")).toBeNull();
});
