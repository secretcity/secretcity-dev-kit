import type { MouseEvent } from "react";
import { LinkButton } from "@cloudflare/kumo/components/button";
import { useRouter } from "@tanstack/react-router";
import type { NavLinkProps, NavLinkRenderer } from "@secretcity/ui";

type ClickHandler = (event: MouseEvent<HTMLAnchorElement>) => void;

/** True for a plain left click that should stay inside the app. */
function isInAppClick(event: MouseEvent<HTMLAnchorElement>, target: string | undefined): boolean {
  const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  return event.button === 0 && !modified && (target === undefined || target === "_self");
}

/**
 * Returns a click handler that moves to `href` through the router's history, without a page load,
 * when the link points at this app. Modified clicks, other targets and absolute URLs keep the
 * browser's own behaviour, so "open in new tab" and external links still work.
 */
function useRouterClick(
  href: string,
  target: string | undefined,
  onClick: ClickHandler | undefined,
): ClickHandler {
  const router = useRouter();
  return (event) => {
    onClick?.(event);
    if (event.defaultPrevented || !href.startsWith("/") || !isInAppClick(event, target)) return;
    event.preventDefault();
    router.history.push(href);
  };
}

function RouterAnchor({ href, onClick, target, ...rest }: NavLinkProps) {
  const handleClick = useRouterClick(href, target, onClick);
  return <a {...rest} href={href} onClick={handleClick} target={target} />;
}

/** An in-app link: a plain anchor whose click moves through the router without a page load. */
export function AppLink(props: NavLinkProps) {
  return <RouterAnchor {...props} />;
}

/** The frame's link renderer: pass it as `renderLink` to `AppFrame` and `SectionSubnav`. */
export const renderRouterLink: NavLinkRenderer = (props) => <RouterAnchor {...props} />;

/** A Kumo link button that navigates in-app through the router. */
export function AppLinkButton({
  href,
  onClick,
  target,
  ...rest
}: React.ComponentProps<typeof LinkButton> & { readonly href: string }) {
  const handleClick = useRouterClick(href, target, onClick);
  return <LinkButton {...rest} href={href} onClick={handleClick} target={target} />;
}
