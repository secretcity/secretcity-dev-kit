import type { ReactNode } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { ChangeBadge, InfoBadge, NeedsYouBadge } from "./badges.tsx";

/**
 * The pieces an assistant draws inside its own page when that page is built from the kit. The
 * panel frames the assistant's site, so these never run inside the app's panel itself; they are
 * here so every assistant labels tool calls and approvals the same way.
 */

/** What a tool call does: reads something, or changes something. */
export type AssistantToolClass = "reads" | "changes";

/** Props for {@link AssistantToolClassBadge}. */
export interface AssistantToolClassBadgeProps {
  readonly toolClass: AssistantToolClass;
}

/** A tool call's class: "Reads" is information (blue), "Changes" is a change (violet). Never red. */
export function AssistantToolClassBadge({ toolClass }: AssistantToolClassBadgeProps) {
  return toolClass === "reads" ? <InfoBadge>Reads</InfoBadge> : <ChangeBadge>Changes</ChangeBadge>;
}

/** Props for {@link AssistantToolCall}. */
export interface AssistantToolCallProps {
  /** The tool's name as the assistant calls it, such as `get_metrics`. */
  readonly name: string;
  readonly toolClass: AssistantToolClass;
  /** What it read or would change, in words: "Service A, last 6 hours". */
  readonly summary?: ReactNode;
}

/** One tool call in a conversation: its name in mono, its class pill, and a line on what it touched. */
export function AssistantToolCall({ name, summary, toolClass }: AssistantToolCallProps) {
  return (
    <div
      className="flex flex-col gap-1 border border-line bg-surface-raised px-3 py-2"
      data-assistant-tool-call={toolClass}
    >
      <div className="flex items-center gap-2">
        <code className="small font-mono text-ink">{name}</code>
        <AssistantToolClassBadge toolClass={toolClass} />
      </div>
      {summary === undefined ? null : <p className="small m-0 text-ink-muted">{summary}</p>}
    </div>
  );
}

/**
 * The Approve button's colours: `inverse` ground, `on-inverse` text. Both are global tokens, not
 * Kumo's, so they are the same under the secretcity and Kumo presets, and each mode defines them.
 */
export const APPROVE_BUTTON_CLASSES =
  "bg-inverse !text-on-inverse ring-0 not-disabled:hover:bg-inverse disabled:!text-on-inverse/70";

/** Props for {@link AssistantApproval}. */
export interface AssistantApprovalProps {
  /** What will happen if the person approves, in one sentence. */
  readonly action: ReactNode;
  /** The tool that would run, such as `rollout.pause`. */
  readonly tool: string;
  /** How it can be undone, when it can: "Can be resumed". */
  readonly reversal?: string;
  readonly onApprove: () => void;
  readonly onDecline: () => void;
}

/**
 * An action waiting for the person. The "Needs you" pill is the one brand red in the panel; the
 * tool carries the Changes class; Approve is solid ink. Nothing changes until it is approved.
 */
export function AssistantApproval({
  action,
  onApprove,
  onDecline,
  reversal,
  tool,
}: AssistantApprovalProps) {
  return (
    <section
      aria-label="Approval needed"
      className="flex flex-col gap-3 border border-line-strong bg-surface p-3"
      data-assistant-approval=""
    >
      <div className="flex items-center gap-2">
        <p className="nav m-0 text-ink">Approval needed</p>
        <span className="flex-1" />
        <NeedsYouBadge />
      </div>
      <p className="body m-0 text-ink">{action}</p>
      <div className="flex flex-wrap items-center gap-2">
        <AssistantToolClassBadge toolClass="changes" />
        <code className="small font-mono text-ink-muted">
          {tool}
          {reversal ? ` · ${reversal}` : ""}
        </code>
      </div>
      <div className="flex items-center gap-2">
        {/*
         * Solid ink, not the brand red: the "Needs you" pill is the panel's one red. Kumo's
         * secondary variant sets `!text-kumo-default` and a tinted hover; the important text
         * colour and the same-variant hover replace both (tailwind-merge drops Kumo's), so the
         * label is `on-inverse` on `inverse` in every preset and mode, at rest and on hover.
         */}
        <Button
          className={APPROVE_BUTTON_CLASSES}
          onClick={onApprove}
          size="sm"
          variant="secondary"
        >
          Approve
        </Button>
        <Button onClick={onDecline} size="sm" variant="secondary">
          Decline
        </Button>
      </div>
      <p className="small m-0 text-ink-muted">Nothing changes until you approve.</p>
    </section>
  );
}
