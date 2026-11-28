import type { AnchorHTMLAttributes, ReactElement } from "react";

/** What the shell hands a link renderer: the anchor's attributes, with a required `href`. */
export type NavLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { readonly href: string };

/**
 * Draws one navigation link. The shell and the section sub-navigation render plain `<a>` elements
 * unless the app passes a renderer, which lets a client-side router handle the click while the
 * `href`, `aria-current` and classes stay the shell's.
 */
export type NavLinkRenderer = (props: NavLinkProps) => ReactElement;

/** The default renderer: a plain anchor, so the browser loads the next page. */
export const plainNavLink: NavLinkRenderer = (props) => <a {...props} />;
