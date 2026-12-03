import { palette } from "@secretcity/ui";

/** A series takes its colour from the data palette, in its fixed slot. */
export function requestsSeries(dark: boolean) {
  return { name: "Requests", color: palette.series(1, dark) };
}
