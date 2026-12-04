import { createFileRoute } from "@tanstack/react-router";
import { PatternsOverviewPage } from "../pages/patterns-overview-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/patterns/")({
  staticData: { page: pageFor("/patterns") },
  component: PatternsOverviewPage,
});
