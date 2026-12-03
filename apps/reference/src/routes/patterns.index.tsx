import { createFileRoute } from "@tanstack/react-router";
import { PatternsOverviewPage } from "../pages/patterns-overview-page.tsx";

export const Route = createFileRoute("/patterns/")({
  staticData: {
    page: {
      title: "Overview",
      description:
        "Everything at a glance: what needs you, the overall state, six figures, the map, then the groups. Detail is one click or one hover away. The data is a neutral sample.",
      pattern: "overview",
    },
  },
  component: PatternsOverviewPage,
});
