import { Fragment, useEffect, useState, type ReactNode } from "react";
import { CaretDown, CaretRight, Copy, Image, List } from "@phosphor-icons/react";
import { ApplicationBrand, type ApplicationLogoProps } from "./application-logo.tsx";
import { useBrandMarks } from "./brand-marks.tsx";
import { plainNavLink, type NavLinkRenderer } from "./nav-link.tsx";

/**
 * The site frame and the docs layout: for pages read top to bottom (a landing page, guides,
 * reference). Anything a person checks, compares or acts on sits in `AppFrame` instead; never mix
 * the two on one page. Ported from the secretcity ops frame and the dev kit 1.0 mockups.
 */

/** A link in the site's top bar or footer. */
export interface SiteLink {
  readonly href: string;
  readonly label: string;
}

/** A column of links in the site footer. */
export interface SiteFooterColumn {
  readonly title: string;
  readonly links: readonly SiteLink[];
}

/** Props for {@link SiteFrame}. */
export interface SiteFrameProps {
  readonly brand: ApplicationLogoProps & { readonly family?: string };
  /** The main navigation in the top bar. */
  readonly nav: readonly SiteLink[];
  /** The href of the current top-level section: its link is marked. */
  readonly currentHref: string;
  /**
   * The path of the page itself. The section's link is `aria-current="page"` on that page and
   * `aria-current="true"` on a sub-page; with no path it is always `true`.
   */
  readonly currentPath?: string;
  /** The top bar's right end: one action and the user menu. */
  readonly actions?: ReactNode;
  readonly footerColumns?: readonly SiteFooterColumn[];
  /** The line under the brand in the footer. */
  readonly footerNote?: ReactNode;
  /** The footer's bottom bar, after the brand line: the version, a link. */
  readonly footerBar?: ReactNode;
  readonly renderLink?: NavLinkRenderer;
  readonly children: ReactNode;
}

/** The site frame: a 64px top bar with the main navigation, the page, and a footer of link columns. */
export function SiteFrame({
  actions,
  brand,
  children,
  currentHref,
  currentPath,
  footerBar,
  footerColumns = [],
  footerNote,
  nav,
  renderLink = plainNavLink,
}: SiteFrameProps) {
  // A theme's own lockup, when it gives one (`BrandMarksProvider`); else the tile lockup.
  const { lockup } = useBrandMarks();
  const links = (className?: string) =>
    nav.map((link) => (
      <Fragment key={link.href}>
        {renderLink({
          href: link.href,
          children: link.label,
          ...(className ? { className } : {}),
          // The section the page is in, not the page itself: `true`, so a sub-page does not claim
          // to be the page its section's link opens.
          ...(link.href === currentHref
            ? { "aria-current": currentPath === link.href ? ("page" as const) : (true as const) }
            : {}),
        })}
      </Fragment>
    ));
  const brandLink = renderLink({
    href: nav[0]?.href ?? "/",
    className: "flex items-center gap-3 text-ink no-underline",
    "aria-label": `${brand.applicationTitle}, home`,
    children: lockup ?? <ApplicationBrand {...brand} />,
  });
  return (
    <div className="sc-site">
      <a
        className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface focus:p-3"
        href="#main"
      >
        Skip to content
      </a>
      <header className="sc-site-top">
        {brandLink}
        <nav aria-label="Main" className="sc-topnav">
          {links()}
        </nav>
        <span className="flex-1" />
        {actions}
      </header>
      <details className="sc-mnav">
        <summary>
          <span className="inline-flex items-center gap-2">
            <List aria-hidden={true} size={16} />
            Menu
          </span>
          <CaretDown aria-hidden={true} className="sc-caret" size={14} />
        </summary>
        <nav aria-label="Main, narrow">{links()}</nav>
      </details>
      <main className="sc-site-main" id="main" tabIndex={-1}>
        {children}
      </main>
      <footer className="sc-site-foot">
        <div className="sc-site-foot-in">
          <div className="flex flex-col gap-2">
            <ApplicationBrand {...brand} />
            {footerNote ? <p className="small m-0 text-ink-muted">{footerNote}</p> : null}
          </div>
          {footerColumns.map((column) => (
            <div key={column.title}>
              <h2>{column.title}</h2>
              {column.links.map((link) => (
                <Fragment key={link.href + link.label}>
                  {renderLink({ href: link.href, children: link.label })}
                </Fragment>
              ))}
            </div>
          ))}
        </div>
        {footerBar ? <div className="sc-site-foot-bar">{footerBar}</div> : null}
      </footer>
    </div>
  );
}

/** One crumb: the last is the page itself and has no link. */
export interface Crumb {
  readonly label: string;
  readonly href?: string;
}

/** Breadcrumbs: where the page sits, each level a link except the page itself. */
export function Breadcrumbs({
  crumbs,
  renderLink = plainNavLink,
}: {
  readonly crumbs: readonly Crumb[];
  readonly renderLink?: NavLinkRenderer;
}) {
  return (
    <nav aria-label="Breadcrumb" className="sc-crumbs">
      <ol>
        {crumbs.map((crumb, index) => {
          const last = index === crumbs.length - 1;
          return (
            <li key={`${crumb.label}${index}`}>
              {index > 0 ? <CaretRight aria-hidden={true} size={14} /> : null}
              {last || crumb.href === undefined ? (
                <span aria-current={last ? "page" : undefined}>{crumb.label}</span>
              ) : (
                renderLink({ href: crumb.href, children: crumb.label })
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** One entry of the docs side navigation; children show when it or one of them is current. */
export interface DocsNavItem {
  readonly label: string;
  readonly href: string;
  readonly children?: readonly DocsNavItem[];
}

/** One heading in the on-this-page list. */
export interface TocItem {
  readonly id: string;
  readonly label: string;
  readonly children?: readonly TocItem[];
}

/** Props for {@link DocsLayout}. */
export interface DocsLayoutProps {
  /** The section's own page, at the top of the side navigation. */
  readonly section: DocsNavItem;
  readonly currentHref: string;
  readonly crumbs: readonly Crumb[];
  readonly toc: readonly TocItem[];
  readonly renderLink?: NavLinkRenderer;
  readonly children: ReactNode;
}

function containsHref(item: DocsNavItem, href: string): boolean {
  return item.href === href || (item.children ?? []).some((child) => containsHref(child, href));
}

function SideNav({
  currentHref,
  renderLink,
  section,
}: {
  currentHref: string;
  renderLink: NavLinkRenderer;
  section: DocsNavItem;
}) {
  const item = (entry: DocsNavItem, top = false): ReactNode => {
    const current = entry.href === currentHref;
    const open = !current && containsHref(entry, currentHref);
    const kids = entry.children ?? [];
    return (
      <li key={entry.href + entry.label}>
        {renderLink({
          href: entry.href,
          children: entry.label,
          ...(open ? { className: "sc-open" } : {}),
          ...(current ? { "aria-current": "page" as const } : {}),
        })}
        {kids.length > 0 && (current || open || top) ? (
          <ul>{kids.map((kid) => item(kid))}</ul>
        ) : null}
      </li>
    );
  };
  return <ul>{item(section, true)}</ul>;
}

function TocList({ active, items }: { active: string; items: readonly TocItem[] }) {
  return (
    <ol>
      {items.map((entry) => (
        <li key={entry.id}>
          <a aria-current={entry.id === active ? "location" : undefined} href={`#${entry.id}`}>
            {entry.label}
          </a>
          {entry.children && entry.children.length > 0 ? (
            <TocList active={active} items={entry.children} />
          ) : null}
        </li>
      ))}
    </ol>
  );
}

function flatToc(items: readonly TocItem[]): string[] {
  return items.flatMap((entry) => [entry.id, ...flatToc(entry.children ?? [])]);
}

/** The id of the last heading that has scrolled to the top third of the view. */
function useActiveHeading(ids: readonly string[]): string {
  const [active, setActive] = useState(ids[0] ?? "");
  const key = ids.join(" ");
  useEffect(() => {
    const scroller = document.querySelector(".sc-site");
    if (!scroller) return undefined;
    const update = () => {
      let current = ids[0] ?? "";
      for (const id of ids) {
        const heading = document.getElementById(id);
        if (heading && heading.getBoundingClientRect().top < window.innerHeight / 3) current = id;
      }
      setActive(current);
    };
    update();
    scroller.addEventListener("scroll", update, { passive: true });
    return () => scroller.removeEventListener("scroll", update);
    // `key` stands for `ids`: the effect re-runs when the headings change.
  }, [key]);
  return active;
}

/**
 * The docs layout inside the site frame: side navigation, the article with breadcrumbs, and an
 * on-this-page list that tracks the heading in view (a blue edge: information, not chrome). Under
 * 1,180px the list folds into a disclosure above the article; under 768px the side navigation does.
 */
export function DocsLayout({
  children,
  crumbs,
  currentHref,
  renderLink = plainNavLink,
  section,
  toc,
}: DocsLayoutProps) {
  const active = useActiveHeading(flatToc(toc));
  const side = <SideNav currentHref={currentHref} renderLink={renderLink} section={section} />;
  return (
    <div className="sc-docs">
      <nav aria-label={section.label} className="sc-sidenav">
        {side}
      </nav>
      <article className="flex min-w-0 flex-col gap-6">
        <details className="sc-inline-nav sc-for-sidenav">
          <summary>
            In this section
            <CaretDown aria-hidden={true} className="sc-caret" size={14} />
          </summary>
          <div className="sc-sidenav">{side}</div>
        </details>
        <Breadcrumbs crumbs={crumbs} renderLink={renderLink} />
        {toc.length > 0 ? (
          <details className="sc-inline-nav sc-for-toc">
            <summary>
              On this page
              <CaretDown aria-hidden={true} className="sc-caret" size={14} />
            </summary>
            <div className="sc-toc">
              <TocList active={active} items={toc} />
            </div>
          </details>
        ) : null}
        {children}
      </article>
      <aside aria-label="On this page" className="sc-toc">
        {toc.length > 0 ? (
          <>
            <span className="label">On this page</span>
            <TocList active={active} items={toc} />
          </>
        ) : null}
      </aside>
    </div>
  );
}

/** Previous and next at the foot of a long-form page. */
export function Pager({
  next,
  previous,
  renderLink = plainNavLink,
}: {
  readonly previous?: SiteLink;
  readonly next?: SiteLink;
  readonly renderLink?: NavLinkRenderer;
}) {
  return (
    <nav aria-label="Pages" className="sc-pager">
      {previous
        ? renderLink({
            href: previous.href,
            children: [<span key="w">Previous</span>, previous.label],
          })
        : null}
      {next
        ? renderLink({
            href: next.href,
            className: "sc-next",
            children: [<span key="w">Next</span>, next.label],
          })
        : null}
    </nav>
  );
}

/**
 * A code block with its language over it and a copy button. The button says "Copied", or "Copy
 * failed" when the clipboard is missing (a page not served over HTTPS) or refuses. `wrap` breaks
 * long lines (a prompt) instead of scrolling.
 */
export function CodeBlock({
  code,
  label,
  language,
  wrap = false,
}: {
  readonly code: string;
  readonly language: string;
  readonly wrap?: boolean;
  /** What is copied, for the button's name: "Copy starter prompt". Default "Copy". */
  readonly label?: string;
}) {
  const [result, setResult] = useState<"idle" | "copied" | "failed">("idle");
  return (
    <div className="sc-codebox">
      <div className="sc-codebox-h">
        <span>{language}</span>
        <button
          {...(label !== undefined && result === "idle" ? { "aria-label": `Copy ${label}` } : {})}
          className="inline-flex min-h-6 min-w-6 cursor-pointer items-center justify-center gap-1 border-0 bg-transparent px-1 py-0 text-ink-muted"
          onClick={() => {
            const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
            if (!clipboard) {
              setResult("failed");
              return;
            }
            clipboard.writeText(code).then(
              () => setResult("copied"),
              () => setResult("failed"),
            );
          }}
          type="button"
        >
          <Copy aria-hidden={true} size={14} />
          <span>
            {result === "copied" ? "Copied" : result === "failed" ? "Copy failed" : "Copy"}
          </span>
        </button>
        <span aria-live="polite" className="sr-only" role="status">
          {result === "copied" ? "Copied" : result === "failed" ? "Copy failed" : ""}
        </span>
      </div>
      <pre
        aria-label={label ?? `${language} code`}
        className={wrap ? "whitespace-pre-wrap" : undefined}
        role="region"
        tabIndex={0}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}

/** A 16 by 7 image placeholder with a caption, drawn with a faint blue line behind the icon. */
export function ImagePlaceholder({ caption }: { readonly caption: string }) {
  return (
    <figure>
      <div aria-label={`Image placeholder: ${caption}`} className="sc-imgph" role="img">
        <svg aria-hidden={true} className="sc-ph" preserveAspectRatio="none" viewBox="0 0 800 350">
          <path
            d="M0 260 C120 220 180 240 260 190 S420 120 520 150 S680 90 800 70 L800 350 L0 350Z"
            fill="var(--data-1)"
            opacity={0.1}
          />
          <path
            d="M0 260 C120 220 180 240 260 190 S420 120 520 150 S680 90 800 70"
            fill="none"
            stroke="var(--data-1)"
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <span className="relative flex flex-col items-center gap-2">
          <Image aria-hidden={true} size={32} />
          <span className="small">Image placeholder, 16 by 7</span>
        </span>
      </div>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}
