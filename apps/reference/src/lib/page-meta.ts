/** The app section a page belongs to; the shell shows that section's sub-navigation. */
export type AppSection = "kumo";

/**
 * Which frame a page sits in. `app` (the default) is `AppFrame`: the left rail, the header and the
 * dock, for anything a person checks, compares or acts on. `site` is `SiteFrame`: the top bar and
 * footer, for pages read top to bottom (the landing page, guides, the colour reference). The site
 * frame shows no title or description of its own: the page writes its own heading.
 */
export type PageFrame = "app" | "site";

/** What the shell shows above a page: its title and one-line description. */
export interface PageMeta {
  readonly title: string;
  readonly description: string;
  readonly section?: AppSection;
  readonly frame?: PageFrame;
  /** The id of a pattern in `src/patterns/registry.ts`: the page then shows its do and don't and its code. */
  readonly pattern?: string;
}

/** Shown when no route matches the address. */
export const NOT_FOUND_PAGE: PageMeta = {
  title: "Page not found",
  description: "The requested page does not exist in this application.",
};

// Each route file declares `staticData: { page: {...} }`; the root layout reads it from the deepest
// match, so adding a page never touches the shell.
declare module "@tanstack/react-router" {
  interface StaticDataRouteOption {
    readonly page?: PageMeta;
  }
}
