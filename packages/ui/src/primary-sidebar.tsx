import { forwardRef, useMemo, type ComponentType } from "react";
import { Sidebar, useSidebar } from "@cloudflare/kumo/components/sidebar";
import { LinkProvider, type LinkComponentProps } from "@cloudflare/kumo/utils";
import { ApplicationBrand, type ApplicationLogoProps } from "./application-logo.tsx";
import { useBrandMarks } from "./brand-marks.tsx";
import { plainNavLink, type NavLinkRenderer } from "./nav-link.tsx";

/** An icon the sidebar draws before a label: a Phosphor icon, or any component taking `className`. */
export type PrimaryNavIcon = ComponentType<{ className?: string }>;

/** One link in the left sidebar's primary navigation. */
export interface PrimaryNavItem {
  readonly href: string;
  readonly label: string;
  /** Phosphor icon at the `regular` weight. It is all that shows while the sidebar is collapsed. */
  readonly icon?: PrimaryNavIcon;
  /** Pathname prefix that also marks this item current, for example `/admin` for `/admin/users`. */
  readonly activePrefix?: string;
  /** Shown only when the shell is told the person is an admin (`AppFrame`'s `isAdmin`). */
  readonly adminOnly?: boolean;
}

/** A labelled run of primary navigation links; the label is the group's heading in the sidebar. */
export interface PrimaryNavGroup {
  /** Group heading; omit it for a single unlabelled run of links. */
  readonly label?: string;
  readonly items: readonly PrimaryNavItem[];
}

/** What `AppFrame` takes as primary navigation: groups, or a flat list of links (one unlabelled group). */
export type PrimaryNavInput = readonly PrimaryNavGroup[] | readonly PrimaryNavItem[];

function isPrimaryNavGroup(entry: PrimaryNavGroup | PrimaryNavItem): entry is PrimaryNavGroup {
  return "items" in entry;
}

/** Turns the flat-list form of primary navigation into groups, so the sidebar has one shape to draw. */
export function groupPrimaryNav(input: PrimaryNavInput): readonly PrimaryNavGroup[] {
  const entries: readonly (PrimaryNavGroup | PrimaryNavItem)[] = input;
  const first = entries[0];
  if (first === undefined) return [];
  if (isPrimaryNavGroup(first)) return entries.filter(isPrimaryNavGroup);
  return [{ items: entries.filter((entry): entry is PrimaryNavItem => !isPrimaryNavGroup(entry)) }];
}

/** Drops admin-only items for people who are not admins, and any group left with no items. */
export function visiblePrimaryNav(
  groups: readonly PrimaryNavGroup[],
  isAdmin: boolean,
): readonly PrimaryNavGroup[] {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => isAdmin || !item.adminOnly),
    }))
    .filter((group) => group.items.length > 0);
}

/** True when the link is the page on screen: its `href` equals the path, or the path starts with its `activePrefix`. */
export function isCurrentPrimaryItem(item: PrimaryNavItem, currentPath: string): boolean {
  if (item.href === currentPath) return true;
  return item.activePrefix !== undefined && currentPath.startsWith(item.activePrefix);
}

/**
 * Hands Kumo's sidebar links to the app's link renderer, so a click on a primary navigation link
 * goes through the router instead of loading the page. Only the sidebar is covered: the page
 * keeps whatever `LinkProvider` the app set.
 */
function useKumoLinkComponent(renderLink: NavLinkRenderer) {
  return useMemo(
    () =>
      forwardRef<HTMLAnchorElement, LinkComponentProps>(function ShellKumoLink(
        { href, to, ...rest },
        _ref,
      ) {
        return renderLink({ ...rest, href: href ?? to ?? "" });
      }),
    [renderLink],
  );
}

/** Props for {@link PrimarySidebar}. */
export interface PrimarySidebarProps {
  readonly brand: ApplicationLogoProps & { readonly family?: string };
  readonly groups: readonly PrimaryNavGroup[];
  /** Pathname of the page on screen; marks the current item. */
  readonly currentPath: string;
  /** Draws the brand link and, through Kumo's `LinkProvider`, every menu button. */
  readonly renderLink?: NavLinkRenderer;
  /** Extra classes for the rail, such as its place in the frame's grid. */
  readonly className?: string;
  /** Takes the rail out of reach (no focus, no clicks) while the dock lies over the content. */
  readonly inert?: boolean;
}

/**
 * The left rail: the tile and app name in a 64px header row, the primary navigation as labelled
 * groups of icon links, and the collapse trigger in a 64px footer row. Both rows line up with the
 * frame's header and footer rows. It is Kumo's `Sidebar` (collapses to a 57px icon rail, peeks
 * open on hover or focus, slides in over the page under the `md` breakpoint), themed by
 * `secretcity-overrides.css`.
 */
export function PrimarySidebar({
  brand,
  className,
  currentPath,
  groups,
  inert = false,
  renderLink = plainNavLink,
}: PrimarySidebarProps) {
  const linkComponent = useKumoLinkComponent(renderLink);
  // A theme's own lockup, when it gives one (`BrandMarksProvider`); else the tile lockup.
  const { lockup } = useBrandMarks();
  return (
    <LinkProvider component={linkComponent}>
      <Sidebar
        aria-label="Primary"
        inert={inert}
        {...(className === undefined ? {} : { className })}
      >
        <Sidebar.Header className="h-16 px-3" data-frame-row="header">
          {renderLink({
            "aria-label": `${brand.applicationTitle} home`,
            className: "flex min-w-0 items-center",
            href: "/",
            children: lockup ?? (
              <ApplicationBrand
                {...brand}
                textClassName="group-data-[state=collapsed]/sidebar:hidden"
              />
            ),
          })}
        </Sidebar.Header>
        <Sidebar.Content>
          {groups.map((group, index) => (
            <Sidebar.Group key={group.label ?? `group-${index}`}>
              {group.label ? <Sidebar.GroupLabel>{group.label}</Sidebar.GroupLabel> : null}
              <Sidebar.Menu>
                {group.items.map((item) => {
                  const current = isCurrentPrimaryItem(item, currentPath);
                  return (
                    <Sidebar.MenuButton
                      active={current}
                      aria-current={current ? "page" : undefined}
                      href={item.href}
                      icon={item.icon}
                      key={item.href}
                      tooltip={item.label}
                    >
                      {item.label}
                    </Sidebar.MenuButton>
                  );
                })}
              </Sidebar.Menu>
            </Sidebar.Group>
          ))}
        </Sidebar.Content>
        <Sidebar.Footer className="h-16 justify-end px-3" data-frame-row="footer">
          <NavTrigger aria-label="Expand or collapse navigation" />
        </Sidebar.Footer>
      </Sidebar>
    </LinkProvider>
  );
}

/**
 * Kumo's `Sidebar.Trigger` reports the desktop rail's state on every width, so on a phone it says
 * "expanded" with the menu closed. This reports the state of the layer the button controls there.
 */
export function NavTrigger({
  "aria-label": label,
  className,
}: {
  readonly "aria-label": string;
  readonly className?: string;
}) {
  const { isMobile, open, openMobile } = useSidebar();
  return (
    <Sidebar.Trigger
      aria-expanded={isMobile ? openMobile : open}
      aria-label={label}
      {...(className === undefined ? {} : { className })}
    />
  );
}
