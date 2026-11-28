import {
  AbsentBadge,
  BarChart,
  dataTip,
  HealthBadge,
  LineChart,
  RankedBars,
  seriesColour,
  SINGLE_SERIES_COLOUR,
  SplitBar,
  UsageMeter,
} from "@secretcity/ui";
import {
  HALF_HOURS,
  HOURS,
  LATENCY_TARGET_MS,
  NOVEMBER,
  SERVICES,
  wave,
} from "../lib/pattern-samples.ts";
import { PageTools, PatternCard, PeriodSwitch } from "./pattern-parts.tsx";
import { ShareDonut } from "./patterns-overview-page.tsx";

const OUTCOME = {
  completed: "var(--data-good)",
  retried: "var(--data-warning)",
  failed: "var(--data-critical)",
} as const;

/** The scale every small multiple shares, in milliseconds. */
const MULTIPLE_MAX_MS = 500;

/** One small multiple: p95 for a service on the shared scale with the dashed target. */
function SmallMultiple({ index }: { readonly index: number }) {
  const service = SERVICES[index];
  if (!service) return null;
  if (!service.p95) {
    return (
      <div className="sc-mult-m" {...dataTip(service.name, "No reading in this window")}>
        <div className="sc-mult-h">
          <b>{service.name}</b>
          {service.state === "crit" ? (
            <HealthBadge health="down" />
          ) : (
            <AbsentBadge>No data</AbsentBadge>
          )}
        </div>
        <span className="sc-mult-v text-ink-muted">–</span>
        <svg aria-hidden={true} preserveAspectRatio="none" viewBox="0 0 200 48">
          <line
            stroke="var(--line-strong)"
            strokeDasharray="2 3"
            vectorEffect="non-scaling-stroke"
            x1={0}
            x2={200}
            y1={24}
            y2={24}
          />
        </svg>
      </div>
    );
  }
  const values = wave(24, service.p95, service.p95 * 0.15, 90 + index);
  const path = values
    .map(
      (value, step) =>
        `${step === 0 ? "M" : "L"}${((step * 200) / 23).toFixed(1)} ${(48 - (value / MULTIPLE_MAX_MS) * 48).toFixed(1)}`,
    )
    .join(" ");
  const targetY = 48 - (LATENCY_TARGET_MS / MULTIPLE_MAX_MS) * 48;
  return (
    <div
      className="sc-mult-m"
      {...dataTip(service.name, `p95 now *${service.p95} ms*`, `Target ${LATENCY_TARGET_MS} ms`)}
    >
      <div className="sc-mult-h">
        <b>{service.name}</b>
        {service.p95 > LATENCY_TARGET_MS ? (
          <HealthBadge health="degraded" label="Over target" />
        ) : null}
      </div>
      <span className="sc-mult-v">{service.p95} ms</span>
      <svg aria-hidden={true} preserveAspectRatio="none" viewBox="0 0 200 48">
        <line
          stroke="var(--ink-muted)"
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
          x1={0}
          x2={200}
          y1={targetY}
          y2={targetY}
        />
        <path d={`${path} L200 48 L0 48 Z`} fill={SINGLE_SERIES_COLOUR} opacity={0.12} />
        <path
          d={path}
          fill="none"
          stroke={SINGLE_SERIES_COLOUR}
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}

/** Charts: one form per question. Single measures in blue, categories in order, states in health colours. */
export function PatternsChartsPage() {
  const latency = wave(48, 230, 45, 31);
  latency.splice(33, 5, 330, 362, 348, 318, 305);
  const regions = [
    { name: "Region west", values: wave(30, 210, 31, 41, { trend: 0.6 }) },
    { name: "Region north", values: wave(30, 160, 24, 42, { trend: -0.4 }) },
    { name: "Region east", values: wave(30, 120, 18, 43, { trend: 1.2 }) },
  ];
  const throughput = wave(48, 9, 3, 51);
  const stackedSources = [40, 28, 18, 9].map((base, index) =>
    wave(30, base, base * 0.25, 61 + index),
  );
  const daily = wave(30, 46, 10, 71);
  const hourlySources = [22, 14, 9, 5].map((base, index) =>
    wave(24, base, base * 0.35, 81 + index),
  );
  const sourceNames = ["Source A", "Source B", "Source C", "Source D"];
  return (
    <div className="flex flex-col gap-6">
      <PageTools note="One form per question. Hover or focus any mark for its detail.">
        <PeriodSwitch />
      </PageTools>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" id="lines">
        <PatternCard
          sub="p95 latency, last 24 hours. The target is a dashed ink line, not a colour."
          title="Line with a target"
        >
          <LineChart
            label="p95 latency against target"
            labels={HALF_HOURS}
            series={[{ name: "p95 latency", colour: SINGLE_SERIES_COLOUR, values: latency }]}
            target={{ value: LATENCY_TARGET_MS, label: `Target ${LATENCY_TARGET_MS} ms` }}
            tip={(index) => {
              const value = latency[index] ?? 0;
              return [
                `p95 *${Math.round(value)} ms*`,
                value > LATENCY_TARGET_MS ? "Over target" : "Within target",
              ];
            }}
            unit=" ms"
          />
        </PatternCard>
        <PatternCard
          sub="Daily requests by region. Three categories, the first three slots of the order beside health."
          title="Several series"
        >
          <LineChart
            label="Daily requests by region"
            labels={NOVEMBER}
            series={regions.map((region, index) => ({
              name: region.name,
              colour: seriesColour(index),
              values: region.values,
            }))}
            tip={(index) => [
              `West *${Math.round(regions[0]?.values[index] ?? 0)}k* · North *${Math.round(regions[1]?.values[index] ?? 0)}k*`,
              `East *${Math.round(regions[2]?.values[index] ?? 0)}k*`,
            ]}
            unit="k"
          />
        </PatternCard>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" id="areas">
        <PatternCard sub="Throughput, last 24 hours. A 12% wash under one blue line." title="Area">
          <LineChart
            area={true}
            height={180}
            label="Throughput"
            labels={HALF_HOURS}
            legend={false}
            series={[{ name: "Throughput", colour: SINGLE_SERIES_COLOUR, values: throughput }]}
            tip={(index) => [`Throughput *${(throughput[index] ?? 0).toFixed(1)} GB*`]}
            unit=" GB"
          />
        </PatternCard>
        <PatternCard sub="Items by source, 30 days. Parts of a whole." title="Stacked area">
          <LineChart
            height={200}
            label="Items by source, stacked"
            labels={NOVEMBER}
            series={sourceNames.map((name, index) => ({
              name,
              colour: seriesColour(index),
              values: stackedSources[index] ?? [],
            }))}
            stacked={true}
            tip={(index) => [
              `Total *${Math.round(stackedSources.reduce((sum, source) => sum + (source[index] ?? 0), 0))}k*`,
              `Largest: Source A *${Math.round(stackedSources[0]?.[index] ?? 0)}k*`,
            ]}
            unit="k"
          />
        </PatternCard>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2" id="bars">
        <PatternCard sub="Items processed per day, November." title="Bars over time">
          <BarChart
            columns={daily.map((value) => [value])}
            label="Items processed per day"
            labels={NOVEMBER}
            series={[{ name: "Items", colour: SINGLE_SERIES_COLOUR }]}
            unit="k"
          />
        </PatternCard>
        <PatternCard
          sub="Requests by service, last 24 hours. Sorted, labelled, one colour."
          title="Ranked bars"
        >
          <RankedBars
            period="in the last 24 hours"
            rows={SERVICES.filter((service) => service.requests > 0)
              .slice(0, 8)
              .map((service) => ({ name: service.name, value: service.requests / 1000 }))}
            unit="k"
          />
        </PatternCard>
      </div>
      <PatternCard sub="Items by source per hour, today. Totals on hover." title="Stacked bars">
        <BarChart
          columns={HOURS.map((_, hour) => hourlySources.map((source) => source[hour] ?? 0))}
          height={200}
          label="Items by source per hour"
          labels={HOURS}
          series={sourceNames.map((name, index) => ({ name, colour: seriesColour(index) }))}
          unit="k"
        />
      </PatternCard>
      <PatternCard
        id="multiples"
        sub="p95 latency per service on one scale (0 to 500 ms), dashed target at 300 ms. A state badge only where something needs a look."
        title="Small multiples"
      >
        <div className="sc-mult">
          {SERVICES.slice(0, 8).map((service, index) => (
            <SmallMultiple index={index} key={service.name} />
          ))}
        </div>
      </PatternCard>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3" id="composition">
        <PatternCard sub="Five slices at most, the rest as Other in grey." title="Share">
          <ShareDonut />
        </PatternCard>
        <PatternCard
          sub="Green, yellow, red by threshold. Ticks mark where the colour changes."
          title="Meters"
        >
          <div className="flex flex-col gap-4">
            <UsageMeter figure="4.6 of 10 TB" label="Storage" value={46} />
            <UsageMeter label="Memory" value={74} />
            <UsageMeter figure="93% of 50M" label="Monthly quota" value={93} />
            <UsageMeter badWhen="low" figure="22% free" label="Free workers" value={22} />
          </div>
        </PatternCard>
        <PatternCard
          sub="Completed, retried, failed: these are states, so they take health colours."
          title="Outcome split"
        >
          <div className="flex flex-col">
            {(
              [
                ["Service A", 98.9, 0.9, 0.2],
                ["Service B", 97.4, 2.2, 0.4],
                ["Service D", 91.0, 7.1, 1.9],
                ["Service G", 62.0, 8.0, 30.0],
              ] as const
            ).map(([name, completed, retried, failed]) => (
              <div className="flex items-center justify-between gap-3 py-1.5" key={name}>
                <span className="small font-semibold">{name}</span>
                <div className="max-w-[260px] flex-1">
                  <SplitBar
                    parts={[
                      { name: "Completed", value: completed, colour: OUTCOME.completed },
                      { name: "Retried", value: retried, colour: OUTCOME.retried },
                      { name: "Failed", value: failed, colour: OUTCOME.failed },
                    ]}
                  />
                </div>
              </div>
            ))}
          </div>
        </PatternCard>
      </div>
      <PatternCard
        id="popovers"
        sub="The popover anatomy every chart above uses."
        title="Detail on hover"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="sc-tipbox relative" style={{ position: "relative" }}>
            <b>Region east</b>
            <span>Degraded: slower than target</span>
            <span>
              <em>2.7k/s</em> to the hub
            </span>
          </div>
          <ul className="small m-0 list-disc pl-5">
            <li>A title naming the thing, then one or two points. No more.</li>
            <li>12 px text, the figure in ink and semibold, the words muted.</li>
            <li>
              Opens on hover and on keyboard focus; Escape closes it. Never holds the only copy of a
              figure.
            </li>
            <li>The state word comes first when the thing has a state.</li>
          </ul>
        </div>
      </PatternCard>
    </div>
  );
}
