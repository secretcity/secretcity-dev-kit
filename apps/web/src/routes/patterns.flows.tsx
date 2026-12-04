import { createFileRoute } from "@tanstack/react-router";
import { PatternsFlowsPage } from "../pages/patterns-flows-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/patterns/flows")({
  staticData: { page: pageFor("/patterns/flows") },
  component: PatternsFlowsPage,
});
