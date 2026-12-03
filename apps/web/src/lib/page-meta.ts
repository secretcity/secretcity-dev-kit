/** The app section a page belongs to; the shell shows that section's sub-navigation. */
export type AppSection = "admin";

/** What the shell shows above a page: its title and one-line description. */
export interface PageMeta {
  readonly title: string;
  readonly description: string;
  readonly section?: AppSection;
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
