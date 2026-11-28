import type { ReactNode } from "react";
import { Empty } from "@cloudflare/kumo/components/empty";

/** Props for the placeholder shown where a list or page has nothing yet. */
export interface EmptyStateProps {
  /** What is missing, in a short sentence-case line, such as "No invoices yet". */
  readonly title: string;
  /** What the person can do about it. */
  readonly description?: string;
  /** A Phosphor icon at `regular` weight. */
  readonly icon?: ReactNode;
  /** The next action, normally one `BrandButton` or a link. */
  readonly action?: ReactNode;
}

/** An empty state: an icon, a title, what to do next and the action that does it. */
export function EmptyState({ action, description, icon, title }: EmptyStateProps) {
  return (
    <Empty
      title={title}
      {...(description === undefined ? {} : { description })}
      {...(icon === undefined ? {} : { icon })}
      {...(action === undefined ? {} : { contents: action })}
    />
  );
}
