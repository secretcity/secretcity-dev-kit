import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen.ts";

/** The reference site's router: file-based routes from `src/routes`, preloading a page when a link is hovered. */
export const router = createRouter({
  routeTree,
  defaultPreload: "intent",
  defaultPendingComponent: PagePending,
});

function PagePending() {
  return <p className="small text-ink-muted">Loading page…</p>;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
