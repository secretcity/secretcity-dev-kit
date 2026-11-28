/**
 * The dotted globe's geometry: an orthographic projection as pure functions, the far side hidden.
 * No clock, no DOM; the component passes the rotation it wants. Ported from the
 * secretcity ops app; the views are the caller's, not fixed regions.
 */

/** Where the globe looks: the point at its middle. */
export interface GlobeCentre {
  readonly lon: number;
  readonly lat: number;
}

const RADIANS = Math.PI / 180;

/** A point on the drawing, around the globe's centre at (0, 0), y down. */
export interface GlobeProjected {
  readonly x: number;
  readonly y: number;
  /** On the near side of the globe. */
  readonly visible: boolean;
}

/** A point on the globe of `radius` around (0, 0), y down, seen from above `centre`. */
export function projectGlobe(
  lon: number,
  lat: number,
  centre: GlobeCentre,
  radius: number,
): GlobeProjected {
  const lambda = (lon - centre.lon) * RADIANS;
  const phi = lat * RADIANS;
  const phi0 = centre.lat * RADIANS;
  const cosPhi = Math.cos(phi);
  const x = radius * cosPhi * Math.sin(lambda);
  const y = radius * (Math.cos(phi0) * Math.sin(phi) - Math.sin(phi0) * cosPhi * Math.cos(lambda));
  const cosC = Math.sin(phi0) * Math.sin(phi) + Math.cos(phi0) * cosPhi * Math.cos(lambda);
  return { x, y: -y, visible: cosC >= 0 };
}

/** The land dots' longitude and latitude, from the rows of runs in `globe-land.ts`. */
export function landDots(
  rows: readonly (readonly number[])[],
  top: number,
  step: number,
): readonly (readonly [number, number])[] {
  const dots: [number, number][] = [];
  rows.forEach((runs, row) => {
    const lat = top - row * step;
    const columns = Math.max(1, Math.round((360 * Math.cos(lat * RADIANS)) / step));
    const width = 360 / columns;
    for (let index = 0; index + 1 < runs.length; index += 2) {
      const start = runs[index] ?? 0;
      const length = runs[index + 1] ?? 0;
      for (let column = start; column < start + length; column += 1) {
        dots.push([-180 + (column + 0.5) * width, lat]);
      }
    }
  });
  return dots;
}

const round = (value: number) => Math.round(value * 10) / 10;

/**
 * The visible dots as one path of zero-length strokes (drawn round by the stroke's cap), so a few
 * thousand dots are one element.
 */
export function globeDotsPath(
  dots: readonly (readonly [number, number])[],
  centre: GlobeCentre,
  radius: number,
): string {
  const parts: string[] = [];
  for (const [lon, lat] of dots) {
    const point = projectGlobe(lon, lat, centre, radius);
    if (point.visible) parts.push(`M${round(point.x)} ${round(point.y)}h0`);
  }
  return parts.join("");
}

/** A line of the graticule as a path, broken where it passes to the far side. */
function linePath(
  points: readonly (readonly [number, number])[],
  centre: GlobeCentre,
  radius: number,
): string {
  let path = "";
  let drawing = false;
  for (const [lon, lat] of points) {
    const point = projectGlobe(lon, lat, centre, radius);
    if (!point.visible) {
      drawing = false;
      continue;
    }
    path += `${drawing ? "L" : "M"}${round(point.x)} ${round(point.y)}`;
    drawing = true;
  }
  return path;
}

/** The graticule: the equator, three parallels and meridians every 60 degrees. */
export function graticulePaths(centre: GlobeCentre, radius: number): readonly string[] {
  const paths: string[] = [];
  for (const lat of [-30, 0, 30, 60]) {
    const points = Array.from({ length: 73 }, (_, index) => [-180 + index * 5, lat] as const);
    paths.push(linePath(points, centre, radius));
  }
  for (let lon = -180; lon < 180; lon += 60) {
    const points = Array.from({ length: 37 }, (_, index) => [lon, -90 + index * 5] as const);
    paths.push(linePath(points, centre, radius));
  }
  return paths.filter((path) => path !== "");
}

/** A bubble's radius: by the square root of its value, so its area follows the value. */
export function bubbleRadius(value: number, largest: number, maxRadius: number): number {
  if (value <= 0 || largest <= 0) return 0;
  return Math.max(3, maxRadius * Math.sqrt(value / largest));
}

/** A unit vector for a longitude and latitude, in degrees. */
function unitVector(lon: number, lat: number): readonly [number, number, number] {
  const lambda = lon * RADIANS;
  const phi = lat * RADIANS;
  return [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)];
}

/** A flow's arc across the globe, from {@link globeArcPath}. */
export interface GlobeArc {
  /** The arc's one visible stretch as a single sub-path, so a comet runs along it without a jump. */
  readonly d: string;
  /** Where the arc starts and ends on the drawing; `visible` is false on the far side. */
  readonly start: GlobeProjected;
  readonly end: GlobeProjected;
}

/** How many straight steps draw one arc. */
const ARC_STEPS = 32;

/**
 * The great-circle arc from `from` to `to`, lifted off the sphere towards its middle (higher for a
 * longer arc), seen from above `centre`. Only the near side is drawn: the arc is cut where it
 * passes over the globe's edge, never looping out beyond it (an arc with a hidden end stays inside
 * the disc). The drawing is one stretch from the
 * visible end (both ends visible keeps the whole arc, which then never leaves the near side).
 * Undefined when both ends are on the far side, or nothing of the arc can be seen.
 */
export function globeArcPath(
  from: GlobeCentre,
  to: GlobeCentre,
  centre: GlobeCentre,
  radius: number,
): GlobeArc | undefined {
  const a = unitVector(from.lon, from.lat);
  const b = unitVector(to.lon, to.lat);
  const dot = Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2]));
  const omega = Math.acos(dot);
  const lift = 0.04 + 0.22 * (omega / Math.PI);
  // An arc that runs behind the globe stops at its edge: its lifted part may not stand out past
  // the disc, where it would loop into empty space with no end.
  const endsSeen =
    projectGlobe(from.lon, from.lat, centre, radius).visible &&
    projectGlobe(to.lon, to.lat, centre, radius).visible;
  let start: GlobeProjected = { x: 0, y: 0, visible: false };
  let end: GlobeProjected = start;
  // Every visible stretch; the longest is drawn, so the path is one continuous sub-path.
  const runs: GlobeProjected[][] = [];
  let run: GlobeProjected[] | undefined;
  for (let index = 0; index <= ARC_STEPS; index += 1) {
    const t = index / ARC_STEPS;
    const s0 = omega < 1e-6 ? 1 - t : Math.sin((1 - t) * omega) / Math.sin(omega);
    const s1 = omega < 1e-6 ? t : Math.sin(t * omega) / Math.sin(omega);
    const x = s0 * a[0] + s1 * b[0];
    const y = s0 * a[1] + s1 * b[1];
    const z = s0 * a[2] + s1 * b[2];
    const lat = Math.atan2(z, Math.hypot(x, y)) / RADIANS;
    const lon = Math.atan2(y, x) / RADIANS;
    const lifted = projectGlobe(lon, lat, centre, radius * (1 + lift * Math.sin(Math.PI * t)));
    const inside = endsSeen || Math.hypot(lifted.x, lifted.y) <= radius;
    const point = { x: round(lifted.x), y: round(lifted.y), visible: lifted.visible && inside };
    if (index === 0) start = point;
    if (index === ARC_STEPS) end = point;
    if (!point.visible) {
      run = undefined;
      continue;
    }
    if (run === undefined) {
      run = [];
      runs.push(run);
    }
    run.push(point);
  }
  if (!start.visible && !end.visible) return undefined;
  const longest = runs.reduce<GlobeProjected[]>(
    (best, candidate) => (candidate.length > best.length ? candidate : best),
    [],
  );
  if (longest.length < 2) return undefined;
  const d = longest
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x} ${point.y}`)
    .join("");
  return { d, start, end };
}
