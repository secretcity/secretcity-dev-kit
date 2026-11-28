import { Tabs, type TabsItem } from "@cloudflare/kumo/components/tabs";
import { plainNavLink, type NavLinkRenderer } from "./nav-link.tsx";

/** One link in a section sub-navigation. */
export interface SectionSubnavItem {
  readonly href: string;
  readonly label: string;
}

function createSectionTab(
  item: SectionSubnavItem,
  currentPath: string,
  renderLink: NavLinkRenderer,
): TabsItem {
  return {
    value: item.href,
    label: item.label,
    nativeButton: false,
    render: (props) =>
      renderLink({
        ...props,
        "aria-current": item.href === currentPath ? "page" : undefined,
        href: item.href,
      }),
  };
}

/** Props for the section sub-navigation under the app header. */
export interface SectionSubnavProps {
  /** Accessible name of the navigation landmark, such as "Kumo section pages". */
  readonly ariaLabel: string;
  /** Pathname of the page on screen; the matching item is marked `aria-current="page"`. */
  readonly currentPath: string;
  readonly items: readonly SectionSubnavItem[];
  /** Draws each link; pass the router's renderer for client-side navigation. Default: a plain anchor. */
  readonly renderLink?: NavLinkRenderer;
}

/** Renders Kumo's link-based Tabs as horizontal navigation between sibling pages of one section. */
export function SectionSubnav({
  ariaLabel,
  currentPath,
  items,
  renderLink = plainNavLink,
}: SectionSubnavProps) {
  const tabs = items.map((item) => createSectionTab(item, currentPath, renderLink));

  return (
    <nav aria-label={ariaLabel} className="w-fit max-w-full overflow-x-auto">
      <Tabs className="w-fit" variant="underline" tabs={tabs} selectedValue={currentPath} />
    </nav>
  );
}
