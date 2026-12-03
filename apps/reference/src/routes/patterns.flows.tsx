import { createFileRoute } from "@tanstack/react-router";
import { PatternsFlowsPage } from "../pages/patterns-flows-page.tsx";

export const Route = createFileRoute("/patterns/flows")({
  staticData: {
    page: {
      title: "Flows and map",
      description: "Where things are and how they move: a map for place, a pipeline for sequence.",
      pattern: "flows",
    },
  },
  component: PatternsFlowsPage,
});
