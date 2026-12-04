import { expect, test } from "vite-plus/test";
import { SERVICES, daysEnding28Nov, stateHistory, uptimeOf, wave } from "../lib/pattern-samples.ts";
import { validateServiceForm } from "./components-page.tsx";
import { filterServices, sortServices } from "./patterns-tables-page.tsx";
import { serviceStatusRows } from "./patterns-status-page.tsx";

const PATTERN_PAGES = [
  "home-page.tsx",
  "guides-pages.tsx",
  "colour-page.tsx",
  "components-page.tsx",
  "shell-page.tsx",
  "pattern-parts.tsx",
  "patterns-overview-page.tsx",
  "patterns-charts-page.tsx",
  "patterns-status-page.tsx",
  "patterns-tables-page.tsx",
  "patterns-flows-page.tsx",
  "patterns-detail-page.tsx",
  "../lib/pattern-samples.ts",
];

const SOURCES: Record<string, string> = import.meta.glob(["./*.tsx", "../lib/pattern-samples.ts"], {
  eager: true,
  import: "default",
  query: "?raw",
});

function source(file: string): string {
  const text = SOURCES[`./${file}`] ?? SOURCES[file];
  if (text === undefined) throw new Error(`No source for ${file}`);
  return text;
}

test("the pattern pages use neutral sample wording: no network, security or product words", () => {
  const banned = /\b(network|firewall|vlan|router|switch(es)?|security|tunnel|dns|ops)\b/i;
  for (const file of PATTERN_PAGES) {
    const words = source(file)
      .split("\n")
      .filter((line) => !/^\s*(import|\*|\/\/|\/\*)/.test(line) && !line.includes('from "'));
    expect(
      words.filter((line) => banned.test(line)),
      file,
    ).toEqual([]);
  }
});

test("the pattern pages hold no colour literal and never draw in the theme red", () => {
  for (const file of PATTERN_PAGES) {
    const text = source(file);
    expect(text, file).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i);
    expect(text, file).not.toMatch(/var\(--red|bg-brand|text-brand|red-text/);
  }
});

test("charts beside health states take the series order, never a health colour as a series", () => {
  for (const file of ["patterns-overview-page.tsx", "patterns-charts-page.tsx"]) {
    const series = source(file).match(/series=\{[^}]*\}/g) ?? [];
    for (const one of series) expect(one, file).not.toMatch(/data-(good|warning|critical|serious)/);
  }
});

test("the sample data is the same on every load", () => {
  expect(wave(5, 10, 2, 7)).toEqual(wave(5, 10, 2, 7));
  expect(stateHistory(30, 3, { slow: 2, bad: 1 })).toEqual(
    stateHistory(30, 3, { slow: 2, bad: 1 }),
  );
  expect(daysEnding28Nov(3)).toEqual(["26 Nov", "27 Nov", "28 Nov"]);
});

test("a service with no data has no uptime; one that is down ends its history down", () => {
  const rows = serviceStatusRows(SERVICES, 30);
  const reports = rows.find((row) => row.name === "Service H");
  expect(reports?.uptime).toBeUndefined();
  expect(reports?.history.every((state) => state === "none")).toBe(true);
  const queue = rows.find((row) => row.name === "Service G");
  expect(queue?.history.at(-1)).toBe("crit");
  expect(uptimeOf(["good", "good"])).toBe("99.99%");
});

test("the services table sorts by any column, worst state first, and filters by name or region", () => {
  expect(sortServices(SERVICES, "requests", "descending")[0]?.name).toBe("Service A");
  expect(
    sortServices(SERVICES, "state", "ascending")
      .map((service) => service.state)
      .slice(0, 2),
  ).toEqual(["crit", "warn"]);
  expect(sortServices(SERVICES, "name", "ascending")[0]?.name).toBe("Service A");
  expect(filterServices(SERVICES, "region east").map((service) => service.name)).toEqual([
    "Service D",
    "Service J",
  ]);
  expect(filterServices(SERVICES, "  ")).toHaveLength(SERVICES.length);
  expect(filterServices(SERVICES, "nothing like this")).toEqual([]);
});

test("the sample form names each problem and passes a whole service", () => {
  expect(validateServiceForm("", "3OO")).toEqual({
    name: "Enter the service's name.",
    target: "Enter the target as a whole number of milliseconds, such as 300.",
  });
  expect(validateServiceForm("Service A", "300")).toEqual({});
});
