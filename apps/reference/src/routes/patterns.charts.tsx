import { createFileRoute } from "@tanstack/react-router";
import { PatternsChartsPage } from "../pages/patterns-charts-page.tsx";

export const Route = createFileRoute("/patterns/charts")({
  staticData: {
    page: {
      title: "Charts",
      description:
        "One form per question. Single measures in blue, categories in the order beside health, states in health colours.",
      pattern: "charts",
    },
  },
  component: PatternsChartsPage,
});
