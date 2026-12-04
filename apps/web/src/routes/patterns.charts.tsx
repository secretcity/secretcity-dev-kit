import { createFileRoute } from "@tanstack/react-router";
import { PatternsChartsPage } from "../pages/patterns-charts-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/patterns/charts")({
  staticData: { page: pageFor("/patterns/charts") },
  component: PatternsChartsPage,
});
