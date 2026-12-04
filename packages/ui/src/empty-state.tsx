import type { ReactNode } from "react";
import { emptyVariants } from "@cloudflare/kumo/components/empty";
import { Text } from "@cloudflare/kumo/components/text";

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
  /** The heading element of the title: 2 by default; 3 or 4 inside a section that has its own h2. */
  readonly headingLevel?: 2 | 3 | 4;
}

/** An empty state: an icon, a title, what to do next and the action that does it. */
export function EmptyState({
  action,
  description,
  headingLevel = 2,
  icon,
  title,
}: EmptyStateProps) {
  const Heading = `h${headingLevel}` as const;
  // The heading token for the level: h2 is the h2 size; h3 and h4 sit inside a section with its own
  // h2 (often the h3 size already), so they take the body size in semibold to read as a step down.
  const headingSize = headingLevel === 2 ? "text-h2" : "text-body font-semibold";
  return (
    <div className={emptyVariants({ size: "base" })}>
      {icon}
      <div className="flex flex-col items-center gap-2.5">
        {description ? (
          <Heading className={`${headingSize} m-0 text-ink`}>{title}</Heading>
        ) : (
          <Text as={Heading} size="base" variant="secondary">
            {title}
          </Text>
        )}
        {description ? (
          <Text
            DANGEROUS_className="max-w-140 text-center text-balance leading-normal"
            size="base"
            variant="secondary"
          >
            {description}
          </Text>
        ) : null}
      </div>
      {action}
    </div>
  );
}
