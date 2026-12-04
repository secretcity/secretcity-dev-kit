import type {
  GlobeFlow,
  GlobePlace,
  MapHub,
  MapPlace,
  MapSource,
  MarkState,
  PipelineFlowProps,
} from "@secretcity/ui";

/**
 * The neutral sample data behind the pattern pages: services A to M, regions by compass point,
 * requests and latency. Every value is made up and seeded, so the pages draw the same on every
 * load and in tests. Replace it with real data in an app; keep the wording neutral in the kit.
 */

/** A seeded random number generator (mulberry32): the same seed gives the same sequence. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** A wavy sample series of `length` points around `base`, never below `floor`. */
export function wave(
  length: number,
  base: number,
  amplitude: number,
  seed: number,
  { floor = 0, noise = 0.35, trend = 0 }: { floor?: number; noise?: number; trend?: number } = {},
): number[] {
  const random = seededRandom(seed);
  const phase = random() * 6;
  return Array.from({ length }, (_, index) => {
    const shape = 0.65 * Math.sin(index / 3.1 + phase) + 0.35 * Math.sin(index / 1.3 + phase * 2);
    const value = base + trend * index + amplitude * shape + amplitude * noise * (random() * 2 - 1);
    return Math.max(floor, value);
  });
}

/** A sample state history: mostly good, with a few slow days and maybe a bad one. */
export function stateHistory(
  length: number,
  seed: number,
  { bad = 0, empty = 0, slow = 2 }: { bad?: number; empty?: number; slow?: number } = {},
): MarkState[] {
  const random = seededRandom(seed);
  const states: MarkState[] = Array.from({ length }, (_, index) =>
    index < empty ? "none" : "good",
  );
  if (empty >= length) return states;
  const pick = () => empty + Math.floor(random() * (length - empty));
  for (let count = 0; count < slow; count += 1) states[pick()] = "warn";
  for (let count = 0; count < bad; count += 1) states[pick()] = "crit";
  return states;
}

const pad = (value: number) => String(value).padStart(2, "0");

/** 00:00 to 23:00. */
export const HOURS: readonly string[] = Array.from({ length: 24 }, (_, hour) => `${pad(hour)}:00`);

/** 00:00, 00:30 ... 23:30. */
export const HALF_HOURS: readonly string[] = Array.from(
  { length: 48 },
  (_, index) => `${pad(Math.floor(index / 2))}:${index % 2 === 0 ? "00" : "30"}`,
);

/** 1 Nov to 30 Nov. */
export const NOVEMBER: readonly string[] = Array.from(
  { length: 30 },
  (_, index) => `${index + 1} Nov`,
);

/** The last `count` days ending 28 Nov 2026, as "26 Nov". */
export function daysEnding28Nov(count: number): string[] {
  const end = Date.UTC(2026, 10, 28);
  const format = new Intl.DateTimeFormat("en-AU", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  return Array.from({ length: count }, (_, index) =>
    format.format(new Date(end - (count - 1 - index) * 86_400_000)),
  );
}

/** The latency target every sample service is held to, in milliseconds. */
export const LATENCY_TARGET_MS = 300;

/** The error-rate target, in percent. */
export const ERROR_TARGET_PERCENT = 0.25;

/** One sample service. */
export interface SampleService {
  readonly name: string;
  readonly detail: string;
  readonly region: string;
  readonly state: MarkState;
  /** Requests in the last 24 hours. */
  readonly requests: number;
  /** p95 latency in milliseconds; 0 when there is no reading. */
  readonly p95: number;
  /** Error rate in percent. */
  readonly errors: number;
  readonly version: string;
  /** A change in flight: a rollout, a version step, or a new service. */
  readonly change?:
    | { readonly kind: "rollout"; readonly share: number; readonly to: string }
    | { readonly kind: "step"; readonly to: string }
    | { readonly kind: "new" };
  readonly updated: string;
  /** The same moment as `updated`, in minutes ago, so a table sorts by real time. */
  readonly updatedMinutes: number;
}

export const SERVICES: readonly SampleService[] = [
  {
    name: "Service A",
    detail: "Public reads",
    region: "Region west",
    state: "good",
    requests: 412_000,
    p95: 182,
    errors: 0.08,
    version: "v4",
    change: { kind: "rollout", share: 40, to: "v5" },
    updated: "2 min ago",
    updatedMinutes: 2,
  },
  {
    name: "Service B",
    detail: "Writes",
    region: "Region north",
    state: "good",
    requests: 268_000,
    p95: 221,
    errors: 0.12,
    version: "v7",
    updated: "5 min ago",
    updatedMinutes: 5,
  },
  {
    name: "Service C",
    detail: "Search",
    region: "Region north",
    state: "good",
    requests: 197_500,
    p95: 264,
    errors: 0.1,
    version: "v3",
    updated: "1 h ago",
    updatedMinutes: 60,
  },
  {
    name: "Service D",
    detail: "Exports",
    region: "Region east",
    state: "warn",
    requests: 88_200,
    p95: 412,
    errors: 0.41,
    version: "v2",
    updated: "38 min ago",
    updatedMinutes: 38,
  },
  {
    name: "Service E",
    detail: "Scheduled jobs",
    region: "Region central",
    state: "good",
    requests: 61_900,
    p95: 96,
    errors: 0.02,
    version: "v9",
    change: { kind: "step", to: "v10" },
    updated: "3 h ago",
    updatedMinutes: 180,
  },
  {
    name: "Service F",
    detail: "Notifications",
    region: "Region south",
    state: "good",
    requests: 54_300,
    p95: 143,
    errors: 0.05,
    version: "v6",
    updated: "Yesterday",
    updatedMinutes: 1440,
  },
  {
    name: "Service G",
    detail: "Queue workers",
    region: "Region west",
    state: "crit",
    requests: 31_000,
    p95: 0,
    errors: 6.8,
    version: "v1",
    updated: "18 min ago",
    updatedMinutes: 18,
  },
  {
    name: "Service H",
    detail: "Reports",
    region: "Region far west",
    state: "none",
    requests: 0,
    p95: 0,
    errors: 0,
    version: "v1",
    change: { kind: "new" },
    updated: "Today",
    updatedMinutes: 300,
  },
  {
    name: "Service J",
    detail: "Media",
    region: "Region east",
    state: "good",
    requests: 140_800,
    p95: 205,
    errors: 0.09,
    version: "v5",
    updated: "4 h ago",
    updatedMinutes: 240,
  },
  {
    name: "Service K",
    detail: "Accounts",
    region: "Region central",
    state: "good",
    requests: 120_400,
    p95: 158,
    errors: 0.04,
    version: "v8",
    updated: "2 d ago",
    updatedMinutes: 2880,
  },
  {
    name: "Service L",
    detail: "Billing runs",
    region: "Region south",
    state: "good",
    requests: 18_700,
    p95: 311,
    errors: 0.21,
    version: "v3",
    updated: "6 h ago",
    updatedMinutes: 360,
  },
  {
    name: "Service M",
    detail: "Archive",
    region: "Region north",
    state: "good",
    requests: 9_400,
    p95: 128,
    errors: 0.01,
    version: "v2",
    updated: "1 w ago",
    updatedMinutes: 10080,
  },
];

/** The sample regions on the map, each with its flow to the hub. */
export const REGIONS: readonly MapPlace[] = [
  { name: "Region west", code: "W", lat: 39, lon: -98, state: "good", rate: "4.1k/s", value: 4100 },
  { name: "Region north", code: "N", lat: 62, lon: 18, state: "good", rate: "3.2k/s", value: 3200 },
  {
    name: "Region central",
    code: "C",
    lat: 8,
    lon: 20,
    state: "good",
    rate: "1.4k/s",
    value: 1400,
  },
  { name: "Region east", code: "E", lat: 36, lon: 128, state: "warn", rate: "2.7k/s", value: 2700 },
  {
    name: "Region south",
    code: "S",
    lat: -27,
    lon: 140,
    state: "good",
    rate: "0.9k/s",
    value: 900,
  },
  {
    name: "Region far west",
    code: "FW",
    lat: -15,
    lon: -55,
    state: "good",
    rate: "0.6k/s",
    value: 600,
  },
];

/** Where every sample flow goes on to: drawn with the "origin" place mark. */
export const HUB: MapHub = {
  name: "Hub",
  lat: 44,
  lon: 52,
  detail: "Every region sends here; 12.9k/s in all",
  kind: "origin",
};

/** Where every sample flow starts: the node at the map's left edge, with its two figures. */
export const SOURCE: MapSource = {
  name: "Requests",
  sub: "last 24 hours",
  figures: [
    { label: "served", value: "1.11M", state: "good" },
    { label: "turned away", value: "9.4k", state: "warn" },
  ],
};

/** Where the sample flow has been seen, without a mark of its own. */
export const SEEN: readonly { readonly lat: number; readonly lon: number }[] = [
  { lat: 51, lon: 0 },
  { lat: 48, lon: 2 },
  { lat: 40, lon: -74 },
  { lat: 34, lon: -118 },
  { lat: 1, lon: 104 },
  { lat: 35, lon: 139 },
  { lat: -34, lon: 151 },
  { lat: -23, lon: -46 },
  { lat: 19, lon: 73 },
  { lat: 25, lon: 55 },
];

/** The regions on the globe: a bubble each, sized by requests, and the hub as an "origin" mark. */
export const GLOBE_PLACES: readonly GlobePlace[] = [
  ...REGIONS.map((region) => ({
    id: region.code ?? region.name,
    name: region.name,
    lat: region.lat,
    lon: region.lon,
    value: (region.value ?? 0) * 60,
    state: region.state,
    detail: `${region.rate} to the hub`,
    ...(region.code === "N" ? { labelSide: "left" as const } : {}),
    ...(region.code === "E" ? { labelSide: "right" as const } : {}),
  })),
  {
    id: "NE",
    name: "Region north-east",
    lat: 55,
    lon: 83,
    value: 61_000,
    state: "good",
    labelSide: "right",
  },
  {
    id: "SE",
    name: "Region south-east",
    lat: 1,
    lon: 104,
    value: 132_000,
    state: "good",
  },
  { id: "H", name: "Hub", lat: HUB.lat, lon: HUB.lon, kind: "origin", detail: HUB.detail },
];

/** Flows on the globe: every region sends to the hub, in its state when it needs a look. */
export const GLOBE_FLOWS: readonly GlobeFlow[] = GLOBE_PLACES.filter(
  (place) => place.kind === undefined,
).map((place) => ({
  from: place.id,
  to: "H",
  state: place.state === "warn" || place.state === "crit" ? place.state : "info",
  pulses: place.state === "crit" ? 0 : 1,
}));

/** A sample pipeline: three sources into intake, kept, served, read by three consumers. */
export const PIPELINE: PipelineFlowProps = {
  label:
    "Pipeline, today: all 3 sources sent items, one of them degraded; intake received 1.42M, 99.3% accepted, and set 9.9k aside. 22 tables kept. Served hourly, typical answer in 0.2 s. Read by search, reports and exports.",
  sources: [
    {
      id: "a",
      name: "Source A",
      sub: "last item 4 s ago",
      figure: "812k",
      value: 812_000,
      state: "good",
      fast: true,
    },
    {
      id: "b",
      name: "Source B",
      sub: "last item 12 s ago",
      figure: "396k",
      value: 396_000,
      state: "good",
    },
    {
      id: "c",
      name: "Source C",
      sub: "2 of 6 feeds quiet",
      figure: "212k",
      value: 212_000,
      state: "warn",
      word: "Degraded",
    },
  ],
  consumers: [
    { id: "search", name: "Search", sub: "1,204 answers given", state: "good" },
    { id: "reports", name: "Reports", sub: "18 reports built", state: "good" },
    { id: "exports", name: "Exports", sub: "next run 02:00", state: "none" },
  ],
  intake: {
    heading: "Intake",
    figure: "1.42M",
    caption: "items today",
    accepted: "99.3% accepted",
    setAsideShare: 0.007,
    setAsideTitle: "9.9k set aside",
    setAsideNote: "Items that failed a check wait here for a look.",
  },
  kept: { heading: "Kept", title: "22 tables", sub: "7.9 GB · oldest item 90 days ago" },
  served: { heading: "Served", title: "indexed hourly", sub: "typical answer in 0.2 s" },
};

/** A sample service's history over `length` days, ending in its state today. */
export function serviceHistory(service: SampleService, length: number, seed: number): MarkState[] {
  if (service.state === "none") return stateHistory(length, seed, { empty: length });
  const history = stateHistory(length, seed + 11, {
    slow: service.state === "good" ? 1 : 4,
    bad: service.state === "crit" ? 1 : 0,
  });
  if (service.state !== "good") history[length - 1] = service.state;
  return history;
}

/** Uptime over a history, written "99.97%", or undefined when there is no data. */
export function uptimeOf(history: readonly MarkState[]): string | undefined {
  const recorded = history.filter((state) => state !== "none");
  if (recorded.length === 0) return undefined;
  const good = recorded.filter((state) => state === "good").length / recorded.length;
  return `${Math.min(99.99, 99.2 + good * 0.79).toFixed(2)}%`;
}
