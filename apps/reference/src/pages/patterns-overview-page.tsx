import { CheckCircle, Clock, Pulse, Stack, Tray, WarningCircle } from "@phosphor-icons/react";
import {
  BarChart,
  DonutChart,
  LineChart,
  NeedsYouStrip,
  PostureBanner,
  PriorityStrip,
  RankedBars,
  seriesColour,
  SeverityBadge,
  SINGLE_SERIES_COLOUR,
  StatTile,
  StatusLines,
  PlaceMap,
} from "@secretcity/ui";
import { AppLink, AppLinkButton, renderRouterLink } from "../lib/router-link.tsx";
import {
  HALF_HOURS,
  HOURS,
  HUB,
  SEEN,
  SOURCE,
  REGIONS,
  SERVICES,
  daysEnding28Nov,
  wave,
} from "../lib/pattern-samples.ts";
import { PageTools, PatternCard, PeriodSwitch, StateBadge } from "./pattern-parts.tsx";
import { serviceStatusRows } from "./patterns-status-page.tsx";

const ICON = { "aria-hidden": true, size: 16 } as const;

/** The figure tiles: five live and one waiting for its first reading. */
export function OverviewFigures() {
  return (
    <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))]">
      <StatTile
        renderLink={renderRouterLink}
        delta={{ direction: "up", text: "4% on yesterday" }}
        href="/patterns/charts"
        icon={<Pulse {...ICON} />}
        label="Requests"
        trend={wave(24, 12, 2, 1)}
        unit="/s"
        value="12.9k"
      />
      <StatTile
        renderLink={renderRouterLink}
        delta={{ direction: "down", text: "12 ms faster", good: true }}
        href="/patterns/charts"
        icon={<Clock {...ICON} />}
        label="p95 latency"
        trend={wave(24, 240, 30, 2)}
        unit="ms"
        value="238"
      />
      <StatTile
        renderLink={renderRouterLink}
        delta={{ direction: "up", text: "0.04 pt worse", good: false }}
        href="/patterns/status"
        icon={<WarningCircle {...ICON} />}
        label="Error rate"
        note="Target under 0.25%"
        tone="warn"
        trend={wave(24, 0.2, 0.05, 3)}
        unit="%"
        value="0.21"
      />
      <StatTile
        renderLink={renderRouterLink}
        delta={{ direction: "flat", text: "Same as last week" }}
        href="/patterns/status"
        icon={<CheckCircle {...ICON} />}
        label="Availability"
        note="30 days, all services"
        unit="%"
        value="99.97"
      />
      <StatTile
        renderLink={renderRouterLink}
        delta={{ direction: "up", text: "8% on yesterday" }}
        href="/patterns/flows"
        icon={<Stack {...ICON} />}
        label="Items processed"
        trend={wave(24, 60, 15, 5)}
        value="1.42M"
      />
      <StatTile
        icon={<Tray {...ICON} />}
        inactive="Lights up when the queue reports its first count."
        label="Queue depth"
      />
    </div>
  );
}

const SOURCES = ["Source A", "Source B", "Source C", "Source D"] as const;

/**
 * The overview dashboard: the summary first. What needs you, one posture banner, six figures, the
 * hero map, the status lines, then the groups. Detail is one click or one hover away.
 */
export function PatternsOverviewPage() {
  const requests = wave(48, 11, 3, 7);
  const sources = [40, 26, 14, 8].map((base, index) => wave(24, base, base * 0.3, 21 + index));
  const days = daysEnding28Nov(30);
  return (
    <div className="flex flex-col gap-6">
      <PageTools note="Updated 09:41 AEDT">
        <PeriodSwitch />
      </PageTools>
      <NeedsYouStrip
        action={
          <AppLinkButton href="/patterns/services" size="sm" variant="secondary">
            Open all
          </AppLinkButton>
        }
        id="needs"
        items={[
          <AppLink className="small text-ink underline" href="/patterns/services/service-a" key="a">
            Approve the Service A rollout to 100%
          </AppLink>,
          <AppLink className="small text-ink underline" href="/patterns/services" key="h">
            Choose an owner for Service H
          </AppLink>,
        ]}
      />
      <PostureBanner title="Service D is slower than its target in Region east" tone="warn">
        p95 is 412 ms against a 300 ms target for 38 minutes. Being watched; nothing needs you yet.
      </PostureBanner>
      <OverviewFigures />
      <section aria-label="Throughput" className="sc-card sc-flush">
        <div className="sc-split-hero">
          <div className="flex flex-col gap-3 p-4">
            <div className="sc-card-h">
              <div>
                <h2>Throughput by region</h2>
                <p>Requests per second into the hub, now. Hover a region.</p>
              </div>
              <div className="sc-legend m-0">
                <span>
                  <i className="sc-round" style={{ background: "var(--data-good)" }} />
                  Healthy
                </span>
                <span>
                  <i className="sc-round" style={{ background: "var(--data-warning)" }} />
                  Degraded
                </span>
                <span>
                  <i className="sc-ln" style={{ background: "var(--info)" }} />
                  Flow
                </span>
              </div>
            </div>
            <PlaceMap ambient={SEEN} hub={HUB} places={REGIONS} source={SOURCE} />
          </div>
          <div className="flex flex-col gap-3 p-4">
            <div>
              <p className="label m-0">Requests, all regions</p>
              <p className="hero-number m-0">
                12.9k<span className="sc-unit">/s</span>
              </p>
              <p className="small m-0 text-ink-muted">Peak today 16.2k/s at 14:00</p>
            </div>
            <LineChart
              area={true}
              height={120}
              label="Requests per second, last 24 hours"
              labels={HALF_HOURS}
              legend={false}
              series={[{ name: "Requests", colour: SINGLE_SERIES_COLOUR, values: requests }]}
              tip={(index) => [`Requests *${(requests[index] ?? 0).toFixed(1)}k/s*`]}
              unit="k"
            />
            <ul className="m-0 list-none p-0">
              {REGIONS.map((region) => (
                <li
                  className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 border-b border-line py-2"
                  key={region.name}
                >
                  <b className="font-semibold">{region.name}</b>
                  <span className="small sc-tab">{region.rate}</span>
                  <StateBadge state={region.state} />
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
      <PatternCard
        flush={true}
        right={renderRouterLink({
          href: "/patterns/status",
          className: "small text-ink underline",
          children: "All status lines",
        })}
        sub="Each cell is one day. An outline means no data."
        title="Service status"
      >
        <StatusLines
          headings={{ name: "Service", history: "Last 30 days", measure: "p95" }}
          labels={days}
          rows={serviceStatusRows(SERVICES.slice(0, 6), 30)}
        />
      </PatternCard>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PatternCard
          right={renderRouterLink({
            href: "/patterns/status",
            className: "small text-ink underline",
            children: "Timeline",
          })}
          sub="10 open, by priority. P1 starts at the danger red and steps down."
          title="Open issues"
        >
          <PriorityStrip counts={{ P1: 1, P2: 2, P3: 4, P4: 3 }} />
          <ul className="m-0 flex list-none flex-col p-0">
            {(
              [
                ["P1", "Service G stopped taking work", "Queue workers in Region west", "18 min"],
                ["P2", "Service D slower than target", "Exports in Region east", "38 min"],
                ["P2", "Retries above normal", "Service B writes", "2 h"],
              ] as const
            ).map(([severity, what, where, age]) => (
              <li
                className="flex items-center gap-3 border-b border-line py-2 last:border-b-0"
                key={what}
              >
                <SeverityBadge severity={severity} />
                <span className="min-w-0 flex-1">
                  <b className="block font-semibold">{what}</b>
                  <span className="small text-ink-muted">{where}</span>
                </span>
                <span className="small sc-tab whitespace-nowrap text-ink-muted">{age}</span>
              </li>
            ))}
          </ul>
        </PatternCard>
        <PatternCard
          sub="Categories take the order beside health, never the health colours."
          title="Items by source, by hour"
        >
          <BarChart
            columns={HOURS.map((_, hour) => sources.map((source) => source[hour] ?? 0))}
            height={170}
            label="Items by source per hour"
            labels={HOURS}
            series={SOURCES.map((name, index) => ({ name, colour: seriesColour(index) }))}
            unit="k"
          />
        </PatternCard>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PatternCard
          sub="Last 24 hours. Five slices at most, the rest as Other."
          title="Share of requests by service"
        >
          <ShareDonut />
        </PatternCard>
        <PatternCard
          sub="Requests in the last 24 hours. One series, one colour: blue."
          title="Busiest services"
        >
          <RankedBars
            period="in the last 24 hours"
            rows={SERVICES.slice(0, 8)
              .filter((service) => service.requests > 0)
              .map((service) => ({ name: service.name, value: service.requests / 1000 }))}
            unit="k"
          />
        </PatternCard>
      </div>
    </div>
  );
}

/** Requests by service as a donut: four services and Other. */
export function ShareDonut() {
  return (
    <DonutChart
      caption="requests"
      slices={[
        { name: "Service A", value: 412, colour: seriesColour(0) },
        { name: "Service B", value: 268, colour: seriesColour(1) },
        { name: "Service C", value: 198, colour: seriesColour(2) },
        { name: "Service J", value: 141, colour: seriesColour(3) },
        { name: "Other", value: 383, colour: "var(--data-other)" },
      ]}
      total="1.40M"
      unit="k"
    />
  );
}
