import type { ReactNode } from "react";
import { AssetRef, type AssetRefProps } from "./asset-ref.tsx";
import { HealthBadge, SeverityBadge, type Health, type Severity } from "./badges.tsx";

/** A value column of an {@link AssetTable}. */
export interface AssetTableColumn {
  /** Key into each row's `values`. */
  readonly key: string;
  /** The column heading, sentence case: "Latency". */
  readonly label: string;
}

/** One asset's row. The table draws every cell, so a row cannot be laid out by hand. */
export interface AssetTableRow {
  /** Stable key for the row. */
  readonly id: string;
  readonly health: Health;
  /** A more exact word for the same condition; see `HealthBadge`. */
  readonly healthLabel?: string;
  /** The asset the row is about. */
  readonly asset: AssetRefProps;
  /** The incident's severity, when there is one. It sits directly after the asset's name. */
  readonly severity?: Severity;
  /** The row's values by column key: a `Value` or a `Duration`. A missing key is an empty cell. */
  readonly values?: Readonly<Record<string, ReactNode>>;
  /** The row's time: a `Time`. */
  readonly time?: ReactNode;
}

/** Props for {@link AssetTable}. */
export interface AssetTableProps {
  /** What the table lists, for assistive technology: "Service checks". */
  readonly caption: string;
  readonly rows: readonly AssetTableRow[];
  /** Value columns, in order, after the asset. */
  readonly columns?: readonly AssetTableColumn[];
  /** Heading of the time column, the last one. Leave it out for a table with no times. */
  readonly timeLabel?: string;
  /** Heading of the asset column. Default "Asset". */
  readonly assetLabel?: string;
  /** Keeps the column headings for assistive technology but does not draw them: a short list in a card. */
  readonly hideHeader?: boolean;
}

/**
 * A table of asset rows in the standard order and alignment (docs/design-system.md, Row order and
 * alignment): health, the asset, severity if there is an incident, then values and time on the
 * right. It is one grid of fixed columns, not a row of loose items: the health column has one
 * fixed width with the badge centred in it, so every asset mark and name starts at the same point
 * whatever the badge says; severity sits directly after the name; values and times are
 * right-aligned in their own columns with tabular figures. The column widths are in
 * `secretcity-components.css` (`.asset-table`).
 */
export function AssetTable({
  assetLabel = "Asset",
  caption,
  columns = [],
  hideHeader = false,
  rows,
  timeLabel,
}: AssetTableProps) {
  return (
    <div className="asset-table-scroll">
      <table className="data-table asset-table" data-asset-table="">
        <caption className="sr-only">{caption}</caption>
        <thead className={hideHeader ? "sr-only" : undefined}>
          <tr>
            <th className="asset-table-health" scope="col">
              Health
            </th>
            <th className="asset-table-asset" scope="col">
              {assetLabel}
            </th>
            {columns.map((column) => (
              <th className="asset-table-value" key={column.key} scope="col">
                {column.label}
              </th>
            ))}
            {timeLabel === undefined ? null : (
              <th className="asset-table-time" scope="col">
                {timeLabel}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr data-asset-row={row.id} key={row.id}>
              <td className="asset-table-health" data-asset-cell="health">
                <HealthBadge
                  health={row.health}
                  {...(row.healthLabel === undefined ? {} : { label: row.healthLabel })}
                />
              </td>
              <th className="asset-table-asset" data-asset-cell="asset" scope="row">
                <span className="asset-table-asset-line">
                  <AssetRef {...row.asset} />
                  {row.severity === undefined ? null : <SeverityBadge severity={row.severity} />}
                </span>
                <span aria-hidden={true} className="asset-table-sub">
                  {columns.flatMap((column) => {
                    const value = row.values?.[column.key];
                    return value === undefined || value === null
                      ? []
                      : [
                          <span key={column.key}>
                            {column.label} {value}
                          </span>,
                        ];
                  })}
                  {timeLabel === undefined || row.time === undefined || row.time === null ? null : (
                    <span>
                      {timeLabel} {row.time}
                    </span>
                  )}
                </span>
              </th>
              {columns.map((column) => (
                <td className="asset-table-value" data-asset-cell="value" key={column.key}>
                  {row.values?.[column.key] ?? null}
                </td>
              ))}
              {timeLabel === undefined ? null : (
                <td className="asset-table-time" data-asset-cell="time">
                  {row.time ?? null}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
