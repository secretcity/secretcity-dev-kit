import { CheckCircle, Clock, HardDrives, Pulse, WarningCircle } from "@phosphor-icons/react";
import { Button } from "@cloudflare/kumo/components/button";
import {
  BarChart,
  Breadcrumbs,
  ChangeBadge,
  HealthBadge,
  InfoBadge,
  LineChart,
  SINGLE_SERIES_COLOUR,
  StatTile,
  StatusStrip,
  Stepper,
  TextAdded,
  TextRemoved,
  Timeline,
  UsageMeter,
  VersionBadge,
} from "@secretcity/ui";
import { AppLink, renderRouterLink } from "../lib/router-link.tsx";
import {
  HALF_HOURS,
  LATENCY_TARGET_MS,
  NOVEMBER,
  daysEnding28Nov,
  stateHistory,
  wave,
} from "../lib/pattern-samples.ts";
import { PatternCard } from "./pattern-parts.tsx";

const ICON = { "aria-hidden": true, size: 16 } as const;

/**
 * One thing in depth: a header with its name, state, version and change, then its figures, latency
 * against target, the rollout, its 90 days, its history and its facts. The primary action is solid
 * ink; changes are violet; progress is not a health state.
 */
export function PatternsServiceDetailPage() {
  const p95 = wave(48, 180, 25, 401);
  const p50 = wave(48, 180, 18, 402).map((value) => value * 0.52);
  const perDay = wave(30, 410, 60, 403);
  const days = daysEnding28Nov(90);
  return (
    <div className="flex flex-col gap-6">
      <Breadcrumbs
        crumbs={[
          { label: "Patterns", href: "/patterns" },
          { label: "Services", href: "/patterns/services" },
          { label: "Service A" },
        ]}
        renderLink={renderRouterLink}
      />
      <section aria-label="Service A" className="sc-card">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <span className="sc-mark sc-lg">
              <HardDrives aria-hidden={true} size={24} />
            </span>
            <div className="flex flex-col gap-2">
              <h2 className="m-0 text-h2">Service A</h2>
              <p className="m-0 text-ink-muted">Public reads · Region west · owned by Team one</p>
              <div className="flex flex-wrap gap-2">
                <HealthBadge health="healthy" />
                <VersionBadge state="in-use" version="v4" />
                <ChangeBadge>v5 at 40%</ChangeBadge>
                <InfoBadge>Tier 1</InfoBadge>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary">Pause rollout</Button>
            <Button variant="primary">Approve to 100%</Button>
          </div>
        </div>
      </section>
      <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))]">
        <StatTile
          delta={{ direction: "up", text: "6% on last week" }}
          icon={<Pulse {...ICON} />}
          label="Requests"
          trend={wave(24, 17, 3, 404)}
          value="412k"
        />
        <StatTile
          delta={{ direction: "down", text: "9 ms faster", good: true }}
          icon={<Clock {...ICON} />}
          label="p95 latency"
          trend={wave(24, 182, 20, 405)}
          unit="ms"
          value="182"
        />
        <StatTile
          delta={{ direction: "flat", text: "No change" }}
          icon={<WarningCircle {...ICON} />}
          label="Error rate"
          trend={wave(24, 0.08, 0.02, 406)}
          unit="%"
          value="0.08"
        />
        <StatTile
          icon={<CheckCircle {...ICON} />}
          label="Uptime, 90 days"
          note="One short slowdown on 26 Nov"
          unit="%"
          value="99.99"
        />
      </div>
      <PatternCard
        sub="Last 24 hours. p95 solid, p50 dashed, same blue: one measure, two cuts."
        title="Latency"
      >
        <LineChart
          height={200}
          label="Service A latency"
          labels={HALF_HOURS}
          series={[
            { name: "p95", colour: SINGLE_SERIES_COLOUR, values: p95 },
            { name: "p50", colour: SINGLE_SERIES_COLOUR, values: p50, dashed: true },
          ]}
          target={{ value: LATENCY_TARGET_MS, label: `Target ${LATENCY_TARGET_MS} ms` }}
          tip={(index) => [
            `p95 *${Math.round(p95[index] ?? 0)} ms*`,
            `p50 *${Math.round(p50[index] ?? 0)} ms*`,
          ]}
          unit=" ms"
        />
      </PatternCard>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PatternCard
          sub="Changes in violet. Progress is information, not a health state."
          title="Rollout of v5"
        >
          <div className="flex flex-col gap-4">
            <Stepper
              current={3}
              label="Rollout"
              steps={["Planned", "Built", "Checked", "Rolling out", "Complete"]}
            />
            <div className="flex flex-wrap items-center gap-6">
              <div>
                <p className="label m-0">Share on v5</p>
                <p className="hero-number m-0">40%</p>
              </div>
              <div className="min-w-[200px] flex-1">
                <UsageMeter label="Share on v5" progress={true} value={40} />
              </div>
            </div>
            <dl className="small m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
              <dt className="text-ink-muted">Started</dt>
              <dd className="m-0">09:12 by A. Kim</dd>
              <dt className="text-ink-muted">Next step</dt>
              <dd className="m-0">100% once you approve</dd>
              <dt className="text-ink-muted">Change</dt>
              <dd className="m-0">
                Reads now use the <TextRemoved>old index</TextRemoved>{" "}
                <TextAdded>new index</TextAdded>
              </dd>
            </dl>
          </div>
        </PatternCard>
        <PatternCard sub="November." title="Requests per day">
          <BarChart
            columns={perDay.map((value) => [value])}
            height={160}
            label="Requests per day"
            labels={NOVEMBER}
            series={[{ name: "Requests", colour: SINGLE_SERIES_COLOUR }]}
            unit="k"
          />
        </PatternCard>
      </div>
      <PatternCard sub="One cell per day." title="Last 90 days">
        <StatusStrip height={32} labels={days} states={stateHistory(90, 77, { slow: 2 })} />
        <div className="sc-axis">
          <span>{days[0]}</span>
          <span>{days.at(-1)}</span>
        </div>
      </PatternCard>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <PatternCard title="History">
          <Timeline
            entries={[
              { at: "09:41", kind: "info", what: "Check passed in all regions", who: "Automatic" },
              { at: "09:12", kind: "change", what: "v5 rolling out to 40%", who: "A. Kim" },
              { at: "08:50", kind: "change", what: "v5 checked", who: "Automatic" },
              {
                at: "Yesterday",
                kind: "good",
                what: "Latency back under target",
                who: "Region west",
              },
              {
                at: "26 Nov",
                kind: "warn",
                what: "Slower than target for 12 minutes",
                who: "Region north",
              },
            ]}
          />
        </PatternCard>
        <PatternCard title="Facts">
          <dl className="small m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2">
            <dt className="text-ink-muted">Regions</dt>
            <dd className="m-0">Region west, Region north</dd>
            <dt className="text-ink-muted">Version</dt>
            <dd className="m-0">
              <VersionBadge state="in-use" version="v4" />
            </dd>
            <dt className="text-ink-muted">Target</dt>
            <dd className="m-0">p95 under 300 ms, errors under 0.25%</dd>
            <dt className="text-ink-muted">Depends on</dt>
            <dd className="m-0">
              <AppLink
                className="text-ink underline decoration-line-strong"
                href="/patterns/services"
              >
                Service B
              </AppLink>
              ,{" "}
              <AppLink
                className="text-ink underline decoration-line-strong"
                href="/patterns/services"
              >
                Service K
              </AppLink>
            </dd>
            <dt className="text-ink-muted">Owner</dt>
            <dd className="m-0">Team one</dd>
            <dt className="text-ink-muted">Updated</dt>
            <dd className="m-0">09:41 AEDT, 28 Nov</dd>
          </dl>
        </PatternCard>
      </div>
    </div>
  );
}
