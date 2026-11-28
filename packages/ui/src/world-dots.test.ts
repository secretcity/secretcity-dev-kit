import { expect, test } from "vite-plus/test";
import { unpackWorld, WORLD_DOTS } from "./world-dots.ts";
import { projectToMap } from "./viz-map.tsx";

test("the packed world unpacks to the ops map's 2,475 dots", () => {
  expect(WORLD_DOTS).toHaveLength(2475);
});

test("a row unpacks short steps from the alphabet and wide gaps from brackets", () => {
  expect(unpackWorld("100:10:0(50)")).toEqual([
    { x: 1, y: 10 },
    { x: 4, y: 10 },
    { x: 9, y: 10 },
  ]);
});

test("north is up and east is right on the projection", () => {
  const north = projectToMap(60, 0);
  const south = projectToMap(-30, 0);
  const east = projectToMap(0, 120);
  const west = projectToMap(0, -90);
  expect(north.y).toBeLessThan(south.y);
  expect(east.x).toBeGreaterThan(west.x);
});
