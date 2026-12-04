import type { ReactNode } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import {
  EnvelopeSimple,
  GithubLogo,
  Globe,
  LinkedinLogo,
  Link as LinkIcon,
  MastodonLogo,
  Plus,
  X,
} from "@phosphor-icons/react";

/** Props for one titled section of a profile page. */
export interface ProfileSectionProps {
  /** Section title in sentence case, such as "About" or "Links". */
  readonly title: string;
  /** One line under the title saying what the section holds. */
  readonly description?: string;
  /** Right end of the header, such as a Save button. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** One titled section of a profile page: a header with optional actions, then its rows. */
export function ProfileSection({ actions, children, description, title }: ProfileSectionProps) {
  return (
    <section className="flex flex-col gap-4 border-t border-line pt-6" aria-label={title}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="h3 text-ink">{title}</h2>
          {description ? <p className="small max-w-measure text-ink-muted">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </header>
      <div className="flex flex-col">{children}</div>
    </section>
  );
}

/** Props for one labelled row inside a profile section. */
export interface ProfileFieldRowProps {
  readonly label: string;
  /** A read-only value, or a form control when the row is editable. */
  readonly children: ReactNode;
  /** Help text under the value. */
  readonly hint?: string;
}

/** One labelled row: the label in the `table-header` style on the left, the value on the right. */
export function ProfileFieldRow({ children, hint, label }: ProfileFieldRowProps) {
  return (
    <div className="grid gap-1 border-b border-line py-3 last:border-b-0 sm:grid-cols-[12rem_1fr] sm:gap-6">
      <dt className="nav">{label}</dt>
      <dd className="small m-0 min-w-0 text-ink">
        {children}
        {hint ? <p className="mt-1 text-ink-muted">{hint}</p> : null}
      </dd>
    </div>
  );
}

/** The kinds of profile link. */
export const PROFILE_LINK_KINDS = [
  "website",
  "github",
  "linkedin",
  "mastodon",
  "email",
  "other",
] as const;

/** One kind from `PROFILE_LINK_KINDS`. */
export type ProfileLinkKind = (typeof PROFILE_LINK_KINDS)[number];

/** One profile link: a label, an https URL (or mailto for email) and a kind. */
export interface ProfileLink {
  readonly label: string;
  readonly url: string;
  readonly kind: ProfileLinkKind;
}

const LINK_ICONS = {
  website: Globe,
  github: GithubLogo,
  linkedin: LinkedinLogo,
  mastodon: MastodonLogo,
  email: EnvelopeSimple,
  other: LinkIcon,
} satisfies Record<
  ProfileLinkKind,
  React.ComponentType<{ size?: number; "aria-hidden"?: boolean }>
>;

/** Props for the link list. */
export interface ProfileLinkListProps {
  readonly links: readonly ProfileLink[];
  /** When set, each row shows a remove button that calls this with the row's index. */
  readonly onRemove?: (index: number) => void;
  /** When set, an "Add link" button follows the list. */
  readonly onAdd?: () => void;
  /** Shown when `links` is empty. */
  readonly emptyText?: string;
}

/**
 * The profile link list: a kind icon, the label and the URL per row. Read-only unless `onRemove`
 * or `onAdd` is given. It only draws; the page that uses it owns the editing state.
 */
export function ProfileLinkList({
  emptyText = "No links yet.",
  links,
  onAdd,
  onRemove,
}: ProfileLinkListProps) {
  return (
    <div className="flex flex-col gap-3">
      {links.length === 0 ? (
        <p className="small text-ink-muted">{emptyText}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {links.map((link, index) => {
            const Icon = LINK_ICONS[link.kind];
            return (
              <li
                className="flex items-center gap-3 border-b border-line py-2"
                key={`${link.kind}:${link.url}`}
              >
                <Icon aria-hidden={true} size={20} />
                <span className="small w-32 shrink-0 truncate text-ink">{link.label}</span>
                <a className="code min-w-0 flex-1 truncate text-ink-muted" href={link.url}>
                  {link.url}
                </a>
                {onRemove ? (
                  <Button
                    aria-label={`Remove ${link.label}`}
                    onClick={() => onRemove(index)}
                    shape="square"
                    size="sm"
                    variant="ghost"
                  >
                    <X aria-hidden={true} size={16} />
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {onAdd ? (
        <div>
          <Button onClick={onAdd} size="sm" variant="secondary">
            <Plus aria-hidden={true} size={16} />
            Add link
          </Button>
        </div>
      ) : null}
    </div>
  );
}
