import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerDialog } from "@cloudflare/kumo/components/layer-dialog";
import {
  CaretRight,
  CheckCircle,
  CircleHalf,
  MinusCircle,
  WarningCircle,
} from "@phosphor-icons/react";
import { EmptyState } from "./empty-state.tsx";

const states = {
  normal: [CheckCircle, "Normal"],
  slow: [CircleHalf, "Slow"],
  partial: [CircleHalf, "Partial"],
  stale: [WarningCircle, "Stale"],
  failed: [WarningCircle, "Failed"],
  unknown: [MinusCircle, "No reading"],
} as const;

export type ReadingState = keyof typeof states;

export function ReadingStatus({ state }: { readonly state: ReadingState }) {
  const [Icon, label] = states[state];
  return (
    <span className="sc-reading-status" data-state={state}>
      <Icon aria-hidden size={16} />
      {label}
    </span>
  );
}

/** The app owns the measurement, scale, incident links and thresholds. */
export function ReadingFrame({
  visual,
  summary,
  children,
}: {
  readonly visual: ReactNode;
  readonly summary: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="sc-readings">
      <div className="sc-reading-frame">
        <div className="sc-reading-plot">{visual}</div>
        <div className="sc-reading-summary">{summary}</div>
      </div>
      {children}
    </div>
  );
}

export interface Reading {
  readonly id: string;
  readonly name: string;
  readonly state: ReadingState;
  readonly value: ReactNode;
  /** Decorative history. Provide the readings in text in the visual or detail. */
  readonly trend?: ReactNode;
}

export function matchingReadings<T extends Reading>(
  rows: readonly T[],
  query: string,
  flagged: boolean,
) {
  const term = query.trim().toLowerCase();
  return rows.filter(
    (row) => (!flagged || row.state !== "normal") && row.name.toLowerCase().includes(term),
  );
}

export interface ReadingListProps<T extends Reading> {
  readonly title: string;
  readonly rows: readonly T[];
  readonly selectedId: string;
  readonly detailOpen: boolean;
  readonly onInspect: (row: T) => void;
  readonly onDismiss: () => void;
  readonly renderDetail: (row: T) => ReactNode;
  /** Opt in only when there is no application-wide command host. */
  readonly searchShortcut?: boolean;
}

/** The selected record stays in the app (often in its route). Filters survive opening and closing. */
export function ReadingList<T extends Reading>({
  title,
  rows,
  selectedId,
  detailOpen,
  onInspect,
  onDismiss,
  renderDetail,
  searchShortcut = false,
}: ReadingListProps<T>) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const [query, setQuery] = useState("");
  const [flagged, setFlagged] = useState(false);
  const [compact, setCompact] = useState(false);
  const visible = matchingReadings(rows, query, flagged);
  const selected = rows.find((row) => row.id === selectedId);
  useEffect(() => {
    if (!searchShortcut || detailOpen) return;
    function find(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        !(event.metaKey || event.ctrlKey) ||
        event.key.toLowerCase() !== "k"
      )
        return;
      event.preventDefault();
      input.current?.focus();
    }
    window.addEventListener("keydown", find);
    return () => window.removeEventListener("keydown", find);
  }, [searchShortcut, detailOpen]);

  return (
    <section aria-labelledby={id} className="sc-reading-list" data-compact={compact}>
      <div className="sc-reading-controls">
        <h2 id={id}>{title}</h2>
        <Input
          type="search"
          aria-label="Filter readings"
          placeholder="Filter readings"
          ref={input}
          aria-keyshortcuts={searchShortcut ? "Meta+k Control+k" : undefined}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
        <Button
          type="button"
          variant="secondary"
          aria-pressed={flagged}
          onClick={() => setFlagged(!flagged)}
        >
          Needs review
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-pressed={compact}
          onClick={() => setCompact(!compact)}
        >
          Compact rows
        </Button>
      </div>
      <p role="status" className="sc-reading-count">
        {visible.length} of {rows.length} shown<span className="sr-only"> · {title}</span>
      </p>
      {visible.length ? (
        <ul aria-label={title}>
          {visible.map((row) => (
            <li key={row.id}>
              <button
                type="button"
                className="sc-reading-row"
                aria-haspopup="dialog"
                aria-current={selectedId === row.id ? "true" : undefined}
                ref={selectedId === row.id ? selectedButton : undefined}
                onClick={() => onInspect(row)}
              >
                <span>{row.name}</span>
                <span aria-hidden className="sc-reading-trend">
                  {row.trend}
                </span>
                <span className="sc-reading-value">{row.value}</span>
                <ReadingStatus state={row.state} />
                <CaretRight aria-hidden size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : rows.length ? (
        <EmptyState
          title="No matching readings"
          description="Try a shorter name or clear both filters."
          action={
            <Button
              type="button"
              onClick={() => {
                setFlagged(false);
                setQuery("");
                input.current?.focus();
              }}
            >
              Clear filters
            </Button>
          }
        />
      ) : (
        <EmptyState title="No readings" description="Choose a different time." />
      )}
      <LayerDialog.Root
        open={detailOpen}
        onOpenChange={(open) => {
          if (!open) onDismiss();
        }}
      >
        <LayerDialog.Content
          closeLabel="Close detail"
          finalFocus={() => selectedButton.current ?? input.current}
        >
          <LayerDialog.Title>{selected?.name ?? "Reading unavailable"}</LayerDialog.Title>
          <LayerDialog.Description>{title}</LayerDialog.Description>
          <LayerDialog.Body>
            {selected ? (
              renderDetail(selected)
            ) : (
              <p role="alert">
                This reading is unavailable. Close the detail and choose another row.
              </p>
            )}
          </LayerDialog.Body>
        </LayerDialog.Content>
      </LayerDialog.Root>
    </section>
  );
}
