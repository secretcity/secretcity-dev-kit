import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import {
  matchingReadings,
  ReadingList,
  ReadingStatus,
  type Reading,
} from "./reading-dashboard.tsx";
import { withReadingRoles } from "./theme-files.ts";

const rows: readonly Reading[] = [
  { id: "a", name: "Service A", state: "normal", value: "30 ms" },
  { id: "b", name: "Service B", state: "failed", value: "–" },
  { id: "c", name: "Service C", state: "partial", value: "80 ms" },
  { id: "d", name: "Service D", state: "stale", value: "70 ms" },
  { id: "e", name: "Service E", state: "unknown", value: "–" },
];

test("filtering keeps original records, including incomplete data", () => {
  expect(matchingReadings(rows, " SERVICE ", true)).toEqual(rows.slice(1));
  expect(matchingReadings(rows, " b", true)).toEqual([rows[1]]);
  expect(matchingReadings(rows, "a", true)).toEqual([]);
  expect(matchingReadings(rows, "", false)).toEqual(rows);
});

test("the list conveys time, selection, missing values and state without graphics", () => {
  const html = renderToStaticMarkup(
    <ReadingList
      title="At 09:26"
      selectedId="b"
      rows={rows}
      detailOpen={false}
      onInspect={() => {}}
      onDismiss={() => {}}
      renderDetail={() => null}
    />,
  );
  expect(html).toContain('aria-label="At 09:26"');
  expect(html.match(/aria-current="true"/g)).toHaveLength(1);
  expect(html.match(/aria-haspopup="dialog"/g)).toHaveLength(rows.length);
  for (const label of ["Normal", "Failed", "Stale", "Partial", "No reading"])
    expect(html).toContain(label);
  expect(renderToStaticMarkup(<ReadingStatus state="slow" />)).toContain("Slow");
});

test("a 2.0 palette supplies missing reading colours without changing any input", () => {
  const theme = {
    color: {
      tokens: [
        { name: "surface", value: "base" },
        { name: "ink", value: "ink" },
        { name: "reading-focus", value: "custom" },
      ],
    },
  };
  const resolved = withReadingRoles(theme);
  expect(resolved.color.tokens).toContainEqual({ name: "reading-surface", value: "base" });
  expect(resolved.color.tokens.filter((token) => token.name === "reading-focus")).toEqual([
    { name: "reading-focus", value: "custom" },
  ]);
  expect(resolved.color.tokens.find((token) => token.name === "reading-wash")).toBeUndefined();
  expect(theme.color.tokens).toHaveLength(3);
});

test("inverted information badges in a 2.0 palette do not invert the selected row", () => {
  const surface = { light: "#ffffff", dark: "#101010" };
  const ink = { light: "#111111", dark: "#fafafa" };
  const resolved = withReadingRoles({
    color: {
      tokens: [
        { name: "surface", value: surface },
        { name: "surface-raised", value: surface },
        { name: "ink", value: ink },
        { name: "info-text", value: surface },
        { name: "info-wash", value: ink },
      ],
    },
  }).color.tokens;
  expect(resolved.find((token) => token.name === "reading-selected")?.value).toEqual(ink);
  expect(resolved.find((token) => token.name === "reading-wash")?.value).toEqual(surface);
});
