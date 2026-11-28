import type { ReactNode } from "react";

/** Props for a thin full-width notice under the header bar. */
export interface NoticeBandProps {
  /** `note` (default) is `surface` with `ink-muted` text; `critical` is the red wash and is read out as an alert. */
  readonly kind?: "note" | "critical";
  readonly children: ReactNode;
  /** A button at the band's right end, such as "Stop" on an impersonation notice. */
  readonly action?: ReactNode;
}

/**
 * A one-line notice that spans the content area directly under the header bar, such as "Demo
 * prices: market data is generated locally and is not real." Pass it, one per notice, in
 * `AppFrame`'s `notice` slot. Use `Callout` for a message inside the page instead.
 */
export function NoticeBand({ action, children, kind = "note" }: NoticeBandProps) {
  const critical = kind === "critical";
  return (
    <div
      className={`small flex items-center gap-3 border-b px-4 py-2 sm:px-8 ${
        critical
          ? "border-red-text bg-red-wash text-red-text"
          : "border-line bg-surface text-ink-muted"
      }`}
      data-notice-kind={kind}
      role={critical ? "alert" : "status"}
    >
      <p className="m-0 min-w-0 flex-1">{children}</p>
      {action}
    </div>
  );
}
