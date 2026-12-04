import { useMemo, useState, type ReactNode } from "react";
import {
  ArrowsDownUp,
  Bell,
  Clock,
  DownloadSimple,
  File,
  HardDrives,
  Image,
  MagnifyingGlass,
  Package,
  Plus,
  Queue,
  Receipt,
  Stack,
  Users,
} from "@phosphor-icons/react";
import { Button } from "@cloudflare/kumo/components/button";
import {
  ChangeBadge,
  compactFigure,
  dataTip,
  EmptyState,
  HealthBadge,
  InfoBadge,
  Sparkline,
  SplitBar,
  VersionBadge,
  VersionChange,
  type MarkState,
} from "@secretcity/ui";
import { AppLink } from "../lib/router-link.tsx";
import {
  ERROR_TARGET_PERCENT,
  LATENCY_TARGET_MS,
  SERVICES,
  seededRandom,
  wave,
  type SampleService,
} from "../lib/pattern-samples.ts";
import { PatternCard, StateBadge } from "./pattern-parts.tsx";

const SERVICE_ICONS = [
  HardDrives,
  Stack,
  MagnifyingGlass,
  Package,
  Clock,
  Bell,
  Queue,
  File,
  Image,
  Users,
  Receipt,
  DownloadSimple,
] as const;

/** The columns a person can sort the services table by. */
export type ServiceSortKey =
  | "name"
  | "state"
  | "region"
  | "requests"
  | "p95"
  | "errors"
  | "updated";

/** Worst first when sorting by state: down, degraded, healthy, no data. */
const STATE_ORDER: Readonly<Record<MarkState, number>> = { crit: 0, warn: 1, good: 2, none: 3 };

/** Sorts services by a column, in either direction; the sample order breaks ties. */
export function sortServices(
  services: readonly SampleService[],
  key: ServiceSortKey,
  direction: "ascending" | "descending",
): SampleService[] {
  const value = (service: SampleService): number | string => {
    if (key === "state") return STATE_ORDER[service.state];
    if (key === "updated") return service.updatedMinutes;
    if (key === "name" || key === "region") return service[key];
    return service[key];
  };
  const sorted = [...services].sort((left, right) => {
    const a = value(left);
    const b = value(right);
    return typeof a === "number" && typeof b === "number"
      ? a - b
      : String(a).localeCompare(String(b));
  });
  return direction === "ascending" ? sorted : sorted.reverse();
}

/** Keeps the services whose name, detail or region holds the filter text. */
export function filterServices(services: readonly SampleService[], text: string): SampleService[] {
  const needle = text.trim().toLowerCase();
  if (needle === "") return [...services];
  return services.filter((service) =>
    [service.name, service.detail, service.region].some((field) =>
      field.toLowerCase().includes(needle),
    ),
  );
}

function VersionCell({ service }: { readonly service: SampleService }) {
  const change = service.change;
  if (change?.kind === "new") return <ChangeBadge fresh={true}>New</ChangeBadge>;
  if (change?.kind === "step") return <VersionChange from={service.version} to={change.to} />;
  if (change?.kind === "rollout") {
    return (
      <span className="inline-flex flex-wrap gap-1">
        <VersionBadge state="in-use" version={service.version} />
        <ChangeBadge>{`${change.to} at ${change.share}%`}</ChangeBadge>
      </span>
    );
  }
  return <VersionBadge version={service.version} />;
}

function outcomeOf(service: SampleService) {
  if (service.state === "crit") return { completed: 62, retried: 8, failed: 30 };
  return {
    completed: 100 - service.errors * 4 - 1,
    retried: 1 + service.errors * 2,
    failed: service.errors * 2,
  };
}

const DASH = <span className="text-ink-muted">–</span>;

function SortHeader({
  active,
  className,
  direction,
  label,
  onSort,
  sortKey,
}: {
  active: ServiceSortKey;
  className?: string;
  direction: "ascending" | "descending";
  label: string;
  onSort: (key: ServiceSortKey) => void;
  sortKey: ServiceSortKey;
}) {
  return (
    <th aria-sort={active === sortKey ? direction : undefined} className={className} scope="col">
      <button className="sc-sorth min-h-6" onClick={() => onSort(sortKey)} type="button">
        {label}
        <ArrowsDownUp aria-hidden={true} size={12} />
      </button>
    </th>
  );
}

/**
 * Tables: dense, sortable and calm. The state in a fixed centred column, numbers right-aligned in
 * tabular figures, sparklines inline, versions in the information colour and changes in the change colour. Colour only where a
 * row needs a look; over-target figures go bold ink, not red.
 */
export function PatternsTablesPage() {
  const [sortKey, setSortKey] = useState<ServiceSortKey>("requests");
  const [direction, setDirection] = useState<"ascending" | "descending">("descending");
  const [filter, setFilter] = useState("");
  const rows = useMemo(
    () => sortServices(filterServices(SERVICES, filter), sortKey, direction),
    [direction, filter, sortKey],
  );
  const onSort = (key: ServiceSortKey) => {
    if (key === sortKey) setDirection(direction === "ascending" ? "descending" : "ascending");
    else {
      setSortKey(key);
      setDirection(
        key === "name" || key === "region" || key === "updated" ? "ascending" : "descending",
      );
    }
  };
  const header = (key: ServiceSortKey, label: string, className?: string) => (
    <SortHeader
      active={sortKey}
      direction={direction}
      label={label}
      onSort={onSort}
      sortKey={key}
      {...(className ? { className } : {})}
    />
  );
  const counts = { good: 0, warn: 0, crit: 0 };
  for (const service of SERVICES) if (service.state !== "none") counts[service.state] += 1;

  return (
    <div className="flex flex-col gap-6">
      <PatternCard
        flush={true}
        right={
          <>
            <HealthBadge health="healthy" label={String(counts.good)} />
            <HealthBadge health="degraded" label={String(counts.warn)} />
            <HealthBadge health="down" label={String(counts.crit)} />
            <Button icon={<Plus aria-hidden={true} />} size="sm" variant="primary">
              Add service
            </Button>
          </>
        }
        title="Services"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-y border-line px-4 py-3">
          <label className="flex min-w-0 items-center gap-2">
            <span className="sr-only">Filter services</span>
            <MagnifyingGlass aria-hidden={true} size={16} />
            <input
              className="small w-56 max-w-full"
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter by name or region"
              type="search"
              value={filter}
            />
          </label>
          <span aria-live="polite" className="small text-ink-muted" role="status">
            {rows.length} of {SERVICES.length} services
          </span>
        </div>
        {rows.length === 0 ? (
          <div className="p-4">
            <EmptyState
              action={
                <Button onClick={() => setFilter("")} variant="secondary">
                  Clear the filter
                </Button>
              }
              description="No service name, purpose or region holds that text. Clear the filter to see every service."
              title="No services match"
            />
          </div>
        ) : (
          <div aria-label="Services table" className="sc-table-scroll" role="region" tabIndex={0}>
            <table className="sc-dt">
              <thead>
                <tr>
                  {header("name", "Service")}
                  {header("state", "State", "text-center")}
                  {header("requests", "Requests, 24 h", "sc-num")}
                  {header("p95", "p95", "sc-num")}
                  {header("errors", "Errors", "sc-num")}
                  <th scope="col">Outcome</th>
                  <th scope="col">Version</th>
                  {header("updated", "Updated")}
                </tr>
              </thead>
              <tbody>
                {rows.map((service) => (
                  <ServiceRow key={service.name} service={service} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="small m-0 border-t border-line px-4 py-3 text-ink-muted">
          Versions are information, in the information colour: <InfoBadge>v4</InfoBadge> a version,
          solid for the one in use. Changes take the change colour.
        </p>
        <div className="small flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-ink-muted">
          <span>
            Showing {rows.length === 0 ? 0 : 1} to {rows.length} of {rows.length}
          </span>
          <span className="flex gap-2">
            <Button disabled={true} size="sm" variant="secondary">
              Previous
            </Button>
            <Button disabled={true} size="sm" variant="secondary">
              Next
            </Button>
          </span>
        </div>
      </PatternCard>
      <RegionLatencyGrid />
    </div>
  );
}

function ServiceRow({ service }: { readonly service: SampleService }) {
  const index = SERVICES.indexOf(service);
  const Icon = SERVICE_ICONS[index] ?? HardDrives;
  const outcome = outcomeOf(service);
  const link: ReactNode =
    service.name === "Service A" ? (
      <AppLink
        className="font-semibold text-ink underline decoration-line-strong"
        href="/patterns/detail"
      >
        {service.name}
      </AppLink>
    ) : (
      <b className="font-semibold whitespace-nowrap">{service.name}</b>
    );
  return (
    <tr>
      <td>
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="sc-mark">
            <Icon aria-hidden={true} size={16} />
          </span>
          <span className="flex min-w-0 flex-col">
            {link}
            <span className="text-xs text-ink-muted">{service.detail}</span>
            <span className="text-xs whitespace-nowrap text-ink-muted">{service.region}</span>
          </span>
        </div>
      </td>
      <td className="text-center">
        <StateBadge state={service.state} />
      </td>
      <td className="sc-num">
        {service.requests ? (
          <span className="inline-flex items-center gap-2.5">
            {compactFigure(service.requests)}
            <Sparkline
              height={20}
              label="Requests trend"
              points={wave(20, service.requests, service.requests * 0.15, 300 + index)}
              width={48}
            />
          </span>
        ) : (
          DASH
        )}
      </td>
      <td className="sc-num">
        {service.p95 ? (
          <span className={service.p95 > LATENCY_TARGET_MS ? "sc-over" : undefined}>
            {service.p95} ms
          </span>
        ) : (
          DASH
        )}
      </td>
      <td className="sc-num">
        {service.requests ? (
          <span className={service.errors > ERROR_TARGET_PERCENT ? "sc-over" : undefined}>
            {service.errors.toFixed(2)}%
          </span>
        ) : (
          DASH
        )}
      </td>
      <td>
        {service.requests ? (
          <SplitBar
            parts={[
              { name: "Completed", value: outcome.completed, colour: "var(--data-good)" },
              { name: "Retried", value: outcome.retried, colour: "var(--data-warning)" },
              { name: "Failed", value: outcome.failed, colour: "var(--data-critical)" },
            ]}
            title={service.name}
            width={64}
          />
        ) : (
          DASH
        )}
      </td>
      <td>
        <VersionCell service={service} />
      </td>
      <td className="small whitespace-nowrap text-ink-muted">{service.updated}</td>
    </tr>
  );
}

const REGION_COLUMNS = [
  ["West", "W1"],
  ["North", "N2"],
  ["Central", "C1"],
  ["East", "E3"],
  ["South", "S1"],
] as const;

/** The slowest reading that still counts as within range, in milliseconds. */
const SLOW_FROM_MS = 400;

function RegionLatencyGrid() {
  const random = seededRandom(9);
  return (
    <PatternCard
      flush={true}
      sub="Last round of checks, in milliseconds. A dot only where a reading needs a look; the healthy majority stays quiet."
      title="Response time by region"
    >
      <div
        aria-label="Response time by region table"
        className="sc-table-scroll"
        role="region"
        tabIndex={0}
      >
        <table className="sc-dt">
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th className="sc-hc" scope="col">
                State
              </th>
              {REGION_COLUMNS.map(([region]) => (
                <th className="sc-num" key={region} scope="col">
                  {region}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SERVICES.slice(0, 7).map((service) => (
              <tr key={service.name}>
                <td>
                  <b className="font-semibold whitespace-nowrap">{service.name}</b>
                </td>
                <td className="sc-hc">
                  <StateBadge state={service.state} />
                </td>
                {REGION_COLUMNS.map(([region, code], column) => {
                  if (service.state === "crit" && column === 0) {
                    return (
                      <td
                        className="sc-num leading-4"
                        key={region}
                        {...dataTip(`${service.name} from ${region}`, "No answer in 10 s")}
                      >
                        <span className="sc-dotc" style={{ background: "var(--data-critical)" }} />
                        <b>Failed</b>
                        <small className="block text-label tracking-normal text-ink-muted">
                          {code}
                        </small>
                      </td>
                    );
                  }
                  const ms =
                    service.state === "warn" && column === 3
                      ? 452
                      : Math.round((service.p95 || 150) * (0.6 + random() * 0.65));
                  return (
                    <td
                      className="sc-num leading-4"
                      key={region}
                      {...dataTip(
                        `${service.name} from ${region}`,
                        `*${ms} ms*`,
                        ms >= SLOW_FROM_MS ? `Slow: over ${SLOW_FROM_MS} ms` : "Within range",
                      )}
                    >
                      {ms >= SLOW_FROM_MS ? (
                        <span className="sc-dotc" style={{ background: "var(--data-warning)" }} />
                      ) : null}
                      {ms} ms
                      <small className="block text-label tracking-normal text-ink-muted">
                        {code}
                      </small>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </PatternCard>
  );
}
