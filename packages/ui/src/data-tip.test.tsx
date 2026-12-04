import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { dataTip, nextTipIndex, parseTip, TipPoint } from "./data-tip.tsx";

test("a tip is a title and at most two points, focusable from the keyboard", () => {
  const props = dataTip(
    "Region east",
    "Degraded",
    "*2.7k/s* to the hub",
    "a third point is dropped",
  );
  expect(props.tabIndex).toBe(0);
  expect(parseTip(props["data-tip"])).toEqual({
    title: "Region east",
    points: ["Degraded", "*2.7k/s* to the hub"],
  });
});

test("a separator inside a point cannot split it", () => {
  expect(parseTip(dataTip("A|B", "x|y")["data-tip"])).toEqual({ title: "A/B", points: ["x/y"] });
});

test("a figure wrapped in asterisks is set in ink", () => {
  const html = renderToStaticMarkup(<TipPoint text="p95 *238 ms* now" />);
  expect(html).toBe("<span>p95 </span><em>238 ms</em><span> now</span>");
});

test("a mark is named from its tip, without the ink markers", () => {
  const props = dataTip("Region east", "Degraded", "*2.7k/s* to the hub");
  expect(props["aria-label"]).toBe("Region east, Degraded, 2.7k/s to the hub");
  expect(props.role).toBe("img");
});

test("arrow keys, Home and End move among sibling marks and stop at the ends", () => {
  expect(nextTipIndex("ArrowRight", 0, 3)).toBe(1);
  expect(nextTipIndex("ArrowDown", 2, 3)).toBe(2);
  expect(nextTipIndex("ArrowLeft", 1, 3)).toBe(0);
  expect(nextTipIndex("ArrowUp", 0, 3)).toBe(0);
  expect(nextTipIndex("Home", 2, 3)).toBe(0);
  expect(nextTipIndex("End", 0, 3)).toBe(2);
  expect(nextTipIndex("a", 0, 3)).toBe(-1);
});
