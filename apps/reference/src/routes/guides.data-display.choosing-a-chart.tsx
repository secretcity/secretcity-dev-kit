import { createFileRoute } from "@tanstack/react-router";
import { GuideChoosingAChartPage } from "../pages/guides-pages.tsx";

export const Route = createFileRoute("/guides/data-display/choosing-a-chart")({
  staticData: {
    page: {
      title: "Choosing a chart",
      description: "Start from the reader’s question, not from the data.",
      frame: "site",
    },
  },
  component: GuideChoosingAChartPage,
});
