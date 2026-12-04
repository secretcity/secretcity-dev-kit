import {
  AbsentBadge,
  HealthBadge,
  HeatGrid,
  PostureBanner,
  RampLegend,
  Sparkline,
  StatusLines,
  Stepper,
  Timeline,
  type MarkState,
  type StatusLineRow,
} from "@secretcity/ui";
import {
  HOURS,
  LATENCY_TARGET_MS,
  SERVICES,
  daysEnding28Nov,
  seededRandom,
  serviceHistory,
  uptimeOf,
  wave,
  type SampleService,
} from "../lib/pattern-samples.ts";
import { PatternCard } from "./pattern-parts.tsx";

/** Status-line rows for sample services: state, `days` of history, uptime and p95 with its trend. */
export function serviceStatusRows(
  services: readonly SampleService[],
  days: number,
): StatusLineRow[] {
  return services.map((service, index) => {
    const history = serviceHistory(service, days, index);
    const uptime = uptimeOf(history);
    return {
      name: service.name,
      detail: `${service.detail} · ${service.region}`,
      state: service.state,
      history,
      ...(uptime ? { uptime } : {}),
      ...(service.p95
        ? {
            measure: (
              <>
                <span className={service.p95 > LATENCY_TARGET_MS ? "font-bold" : undefined}>
                  {service.p95} ms
                </span>
                <Sparkline
                  height={20}
                  label="Latency trend"
                  points={wave(20, service.p95, service.p95 * 0.12, index)}
                  width={56}
                />
              </>
            ),
          }
        : {}),
    };
  });
}

/** The state of a sample service in one hour of today. */
function hourState(service: SampleService, hour: number, random: () => number): MarkState {
  if (service.state === "none") return "none";
  if (service.state === "crit" && hour >= 22) return "crit";
  if (service.state === "warn" && hour >= 8 && hour <= 9) return "warn";
  return random() < 0.02 ? "warn" : "good";
}

const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const LIFECYCLE = ["Received", "Triaged", "In progress", "Resolved", "Reviewed"] as const;

/**
 * Line status: one row per thing, its state in a pill, its history in a strip; an hourly state
 * grid in health colours, activity in the sequential ramp, a timeline and a lifecycle stepper.
 */
export function PatternsStatusPage() {
  const random = seededRandom(5);
  const days = daysEnding28Nov(90);
  const hourServices = SERVICES.slice(0, 8);
  const hourRows = hourServices
    .filter((service) => service.state !== "none")
    .map((service) => ({
      name: service.name,
      states: HOURS.map((_, hour) => hourState(service, hour, random)),
    }));
  const absentServices = hourServices.filter((service) => service.state === "none");
  const activityRows = WEEK.map((day, index) => {
    const weekend = index === 0 || index === 6;
    const values = wave(24, weekend ? 14 : 30, 18, 200 + index).map((value, hour) =>
      Math.max(0, value * (hour < 6 ? 0.25 : 1)),
    );
    return { name: day, values };
  });
  const counts = { good: 0, warn: 0, crit: 0, none: 0 };
  for (const service of SERVICES) counts[service.state] += 1;
  return (
    <div className="flex flex-col gap-6">
      <PostureBanner title="Service G is down" tone="crit">
        Not taking work for 18 minutes in Region west. Raised as P1; an owner is on it.
      </PostureBanner>
      <PatternCard
        flush={true}
        right={
          <>
            <HealthBadge health="healthy" label={`${counts.good} healthy`} />
            <HealthBadge health="degraded" label={`${counts.warn} degraded`} />
            <HealthBadge health="down" label={`${counts.crit} down`} />
            <AbsentBadge>{`${counts.none} no data`}</AbsentBadge>
          </>
        }
        sub="90 days, one cell per day. Hover or focus a cell for the day."
        title="Status lines"
      >
        <StatusLines
          headings={{ name: "Service", history: "Last 90 days", measure: "p95" }}
          labels={days}
          rows={serviceStatusRows(SERVICES, 90)}
        />
      </PatternCard>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PatternCard sub="Today, one cell per hour. State colours only." title="Hourly state">
          <HeatGrid axis={["00:00", "12:00", "23:00"]} columns={HOURS} rows={hourRows} />
          {absentServices.map((service) => (
            <p className="small m-0 flex items-center gap-2" key={service.name}>
              <b className="font-semibold">{service.name}</b>
              <AbsentBadge>No data</AbsentBadge>
            </p>
          ))}
        </PatternCard>
        <PatternCard
          sub="Items processed by hour, last 7 days. Intensity in the sequential ramp."
          title="Activity"
        >
          <HeatGrid
            axis={["00:00", "12:00", "23:00"]}
            columns={HOURS}
            rows={activityRows}
            unit="k items"
          />
          <RampLegend />
        </PatternCard>
      </div>
      <PatternCard sub="A stepper shows where a thing is in its lifecycle." title="Lifecycle">
        <div className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <p className="small m-0 font-semibold">Issue 1042, Service G stopped taking work</p>
            <Stepper current={1} steps={LIFECYCLE} />
          </div>
          <div className="flex flex-col gap-2">
            <p className="small m-0 font-semibold">Issue 1038, retries above normal</p>
            <Stepper current={3} steps={LIFECYCLE} />
          </div>
          <p className="small m-0 text-ink-muted">
            Done steps in the information tint, the current step in solid information colour, steps
            to come as an outline.
          </p>
        </div>
      </PatternCard>
      <PatternCard sub="Today. The marker colour says what kind of event it is." title="Timeline">
        <Timeline
          entries={[
            {
              at: "09:41",
              kind: "crit",
              what: (
                <>
                  <b>Service G</b> stopped taking work
                </>
              ),
              who: "Raised as P1 by the checker",
            },
            {
              at: "09:38",
              kind: "warn",
              what: (
                <>
                  <b>Service D</b> crossed its 300 ms target
                </>
              ),
              who: "Region east",
            },
            {
              at: "09:12",
              kind: "change",
              what: (
                <>
                  <b>Service A</b> v5 rolling out to 40%
                </>
              ),
              who: "Change started by Person A",
            },
            { at: "08:30", kind: "info", what: "Daily report issued", who: "Sent to 4 people" },
            {
              at: "07:55",
              kind: "good",
              what: (
                <>
                  <b>Service B</b> back to normal
                </>
              ),
              who: "Retries under 1% again",
            },
          ]}
        />
      </PatternCard>
    </div>
  );
}
