import type { ReactNode } from "react";
import { Info, Lightbulb, Warning, WarningOctagon } from "@phosphor-icons/react";

const KINDS = {
  note: { Icon: Info, label: "Note" },
  tip: { Icon: Lightbulb, label: "Tip" },
  warning: { Icon: Warning, label: "Warning" },
  critical: { Icon: WarningOctagon, label: "Critical" },
} as const;

/** The kinds of callout: note, tip and warning stay in ink; only critical takes the red wash. */
export type CalloutKind = keyof typeof KINDS;

/** Props for an inline callout. */
export interface CalloutProps {
  readonly kind?: CalloutKind;
  /** Optional bold first line. */
  readonly title?: string;
  readonly children: ReactNode;
}

/**
 * A callout told apart by its kind word and icon, not by hue. Note, tip and warning sit on
 * `surface` in ink; critical sits on `red-wash` with a `red-text` edge, icon and kind word, its body in ink, and is read out as an alert.
 */
export function Callout({ children, kind = "note", title }: CalloutProps) {
  const { Icon, label } = KINDS[kind];
  const critical = kind === "critical";
  return (
    <aside
      className={`flex gap-3 border p-4 ${
        critical ? "border-red-text bg-red-wash text-ink" : "border-line bg-surface text-ink"
      }`}
      data-callout-kind={kind}
      role={critical ? "alert" : "note"}
    >
      <Icon
        aria-hidden={true}
        className={`mt-0.5 shrink-0${critical ? " text-red-text" : ""}`}
        size={20}
      />
      <div className="flex min-w-0 flex-col gap-1">
        <p className={`label m-0 ${critical ? "text-red-text" : "text-current"}`}>{label}</p>
        {title ? <p className="small m-0 font-semibold">{title}</p> : null}
        <div className="small">{children}</div>
      </div>
    </aside>
  );
}
