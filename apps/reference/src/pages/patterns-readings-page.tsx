import { useState } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { ArrowUpRight, PushPin } from "@phosphor-icons/react";
import {
  ReadingFrame,
  ReadingList,
  ReadingStatus,
  Value,
  formatTime,
  formatValueText,
  type ReadingState,
} from "@secretcity/ui";
import "@secretcity/ui/reading-dashboard.css";
import "./patterns-readings.css";

const start = new Date("2026-01-15T09:00:00+11:00");
const clock = (minute: number) => formatTime(new Date(+start + minute * 60_000), start, "clock");
const last = 30;
const limit = 300;
const minutes = Array.from({ length: last + 1 }, (_, index) => index);
const services = ["a", "b", "c", "d", "e"].map((id, i) => ({
  id,
  name: "Service " + id.toUpperCase(),
  samples: minutes.map((m) => {
    if (id === "b" && m === 26) return null;
    const pulse = (i < 2 && m >= 16 + i && m <= 22) || (i === 2 && m >= 5 && m <= 9);
    const base = pulse ? 355 + 38 * Math.cos(m - 19) : 74 + i * 20;
    return Math.round(base + 14 * Math.sin(m * 4 + i) + 18 * Math.cos(m * 0.8 + i));
  }),
}));
const incidents = [
  {
    minute: 26,
    service: "b",
    title: "Missing response times",
    text: "One failed collection and one partial sample.",
  },
  {
    minute: 19,
    service: "a",
    title: "Two slow services",
    text: "Services A and B crossed 300 ms.",
  },
  { minute: 7, service: "c", title: "Short spike", text: "Only Service C crossed 300 ms." },
];

interface Selection {
  readonly minute: number;
  readonly service: string;
  readonly detail: boolean;
}

export function readSelection(query: Record<string, unknown>): Selection {
  const minute = query.minute;
  return {
    minute:
      typeof minute === "number" && Number.isInteger(minute) && minute >= 0 && minute <= last
        ? minute
        : 19,
    service: services.find((s) => s.id === query.service)?.id ?? "a",
    detail: query.detail === true,
  };
}

function stateAt(service: string, minute: number, ms: number | null): ReadingState {
  if (ms === null) return "failed";
  if (service === "c" && minute === 26) return "partial";
  return ms > limit ? "slow" : "normal";
}

export function readingsAt(minute: number) {
  return services.map((service) => {
    const ms = service.samples[minute] ?? null;
    return { ...service, ms, state: stateAt(service.id, minute, ms) };
  });
}

// Break the line across collection failures. The list and time controls carry all values.
function Trace({
  samples,
  minute,
  small = false,
}: {
  readonly samples: readonly (number | null)[];
  readonly minute: number;
  readonly small?: boolean;
}) {
  const x = (m: number) => (m * 600) / last;
  const y = (ms: number) => 180 - (ms * 180) / 500;
  const path = samples
    .map((v, m) => (v === null ? "" : (samples[m - 1] == null ? "M" : "L") + x(m) + "," + y(v)))
    .join(" ");
  const value = samples[minute];
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 600 180"
      preserveAspectRatio="none"
      width="100%"
      height={small ? 26 : 166}
      className="overflow-visible"
    >
      {!small && (
        <>
          {[0, 100, 200, 400, 500].map((ms) => (
            <path
              key={ms}
              d={"M0 " + y(ms) + "H600"}
              stroke="var(--reading-line)"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path
            d={"M0 " + y(limit) + "H600"}
            stroke="var(--reading-warning)"
            strokeDasharray="4 4"
            vectorEffect="non-scaling-stroke"
          />
        </>
      )}
      <path
        d={path}
        stroke="var(--reading-selected)"
        strokeWidth={small ? 1.3 : 2.4}
        fill="none"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={"M" + x(minute) + " 0v180"}
        stroke="var(--reading-muted)"
        vectorEffect="non-scaling-stroke"
      />
      {!small && value != null && (
        <circle
          cx={x(minute)}
          cy={y(value)}
          r={5}
          fill="var(--reading-selected)"
          stroke="var(--reading-surface)"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}

export function ReadingsPage({
  selection,
  change,
}: {
  readonly selection: Selection;
  readonly change: (next: Selection) => void;
}) {
  const [pinned, setPinned] = useState<string | null>(null);
  const { minute, service, detail } = selection;
  const rows = readingsAt(minute);
  const current = rows.find((s) => s.id === service);
  if (!current) return <p role="alert">Unknown service. Choose a service from the list.</p>;
  const choose = (m: number, id = service, open = false) =>
    change({ minute: m, service: id, detail: open });
  const valueAt = (m: number) => {
    const ms = current.samples[m] ?? null;
    const status = stateAt(service, m, ms);
    return (
      clock(m) +
      " · " +
      (ms === null
        ? "Failed"
        : formatValueText(ms, "ms") + (status === "partial" ? " · Partial" : ""))
    );
  };
  const ordered = [...rows].sort((a, b) => Number(b.id === pinned) - Number(a.id === pinned));
  return (
    <ReadingFrame
      visual={
        <>
          <div className="flex items-center justify-between gap-2">
            <h2>{current.name}</h2>
            <span className="font-mono">{clock(minute)} AEDT</span>
          </div>
          <div className="my-2 flex flex-wrap items-center gap-3" aria-live="polite">
            <strong className="text-4xl tracking-tight">
              <Value value={current.ms} unit="ms" />
            </strong>
            <ReadingStatus state={current.state} />
          </div>
          <p className="mb-5 text-reading-muted">95th percentile · Dashed line at 300 ms</p>
          <div className="reading-chart">
            <Trace samples={current.samples} minute={minute} />
            <input
              type="range"
              aria-label="Measurement minute"
              min={0}
              max={last}
              step={1}
              value={minute}
              aria-valuetext={valueAt(minute)}
              onChange={(event) => choose(event.currentTarget.valueAsNumber)}
            />
          </div>
          <div className="mt-2 flex justify-between font-mono text-xs text-reading-muted">
            {[0, 10, 20, 30].map((m) => (
              <span key={m}>{clock(m)}</span>
            ))}
          </div>
          <details className="mt-4">
            <summary className="cursor-pointer font-medium">
              All readings for {current.name}
            </summary>
            <ul className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
              {minutes.map((m) => (
                <li key={m}>
                  <button
                    type="button"
                    className="reading-choice"
                    aria-pressed={minute === m}
                    onClick={() => choose(m)}
                  >
                    {valueAt(m)}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        </>
      }
      summary={
        <>
          <h2 className="mb-3">Moments to review</h2>
          {incidents.map((event) => (
            <button
              className="reading-choice"
              type="button"
              key={event.minute}
              aria-pressed={minute === event.minute && service === event.service}
              onClick={() => choose(event.minute, event.service)}
            >
              <span className="flex items-center justify-between font-mono text-xs">
                {clock(event.minute)}
                <ArrowUpRight aria-hidden size={16} />
              </span>
              <strong className="my-1 block">{event.title}</strong>
              {event.text}
            </button>
          ))}
        </>
      }
    >
      <ReadingList
        title={"Services at " + clock(minute)}
        selectedId={service}
        searchShortcut
        rows={ordered.map((row) => ({
          ...row,
          value: <Value value={row.ms} unit="ms" />,
          trend: <Trace small samples={row.samples} minute={minute} />,
        }))}
        detailOpen={detail}
        onDismiss={() => choose(minute)}
        onInspect={(row) => choose(minute, row.id, true)}
        renderDetail={(row) => (
          <div className="flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <Value value={row.ms} unit="ms" />
              <ReadingStatus state={row.state} />
            </div>
            {row.state === "failed" ? (
              <>
                <p role="alert">
                  Collection failed. Service health is unknown. The last complete sample was at{" "}
                  {clock(minute - 1)}.
                </p>
                <Button onClick={() => choose(minute - 1)}>Show last complete minute</Button>
              </>
            ) : row.state === "partial" ? (
              <p>
                Only two of three samples arrived. Check the next minute before drawing conclusions.
              </p>
            ) : (
              <p>
                The 95th percentile was {row.state === "slow" ? "above" : "within"} the 300 ms
                target. Compare adjacent minutes before investigating a cause.
              </p>
            )}
            <Button
              variant="secondary"
              aria-pressed={pinned === row.id}
              onClick={() => setPinned(pinned === row.id ? null : row.id)}
            >
              <PushPin aria-hidden size={16} />
              {pinned === row.id ? "Unpin service" : "Pin service first"}
            </Button>
          </div>
        )}
      />
    </ReadingFrame>
  );
}
