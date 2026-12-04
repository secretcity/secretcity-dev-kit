import { expect, test } from "vite-plus/test";
import { axisCeiling, compactFigure, niceCeiling, tickDecimals, tickIndices } from "./viz-scale.ts";

test("the axis maximum is the next round number", () => {
  expect(niceCeiling(0)).toBe(1);
  expect(niceCeiling(7)).toBe(8);
  expect(niceCeiling(11)).toBe(12);
  expect(niceCeiling(301)).toBe(400);
  expect(niceCeiling(1000)).toBe(1000);
});

test("figures are written short: 1.4M, 412k, 2.7k, 238", () => {
  expect(compactFigure(1_400_000)).toBe("1.4M");
  expect(compactFigure(2_000_000)).toBe("2M");
  expect(compactFigure(412_000)).toBe("412k");
  expect(compactFigure(2700)).toBe("2.7k");
  expect(compactFigure(1000)).toBe("1k");
  expect(compactFigure(238)).toBe("238");
  expect(compactFigure(0.21, 2)).toBe("0.21");
});

test("tick indices include the first and last point", () => {
  expect(tickIndices(48, 5)).toEqual([0, 12, 24, 35, 47]);
  expect(tickIndices(3, 5)).toEqual([0, 1, 2]);
  expect(tickIndices(1, 5)).toEqual([0]);
  expect(tickIndices(0, 5)).toEqual([]);
});

test("an axis maximum makes four round ticks", () => {
  expect(axisCeiling(16.2)).toBe(20);
  expect(axisCeiling(1.5)).toBe(1.6);
  expect(axisCeiling(100)).toBe(100);
  expect(axisCeiling(0)).toBe(4);
  expect(tickDecimals(20)).toBe(0);
  expect(tickDecimals(1.6)).toBe(1);
  expect(tickDecimals(6)).toBe(1);
  expect(tickDecimals(0.04)).toBe(2);
});
