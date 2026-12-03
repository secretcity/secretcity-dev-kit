import { createFileRoute } from "@tanstack/react-router";
import { KumoOverviewPage } from "../pages/kumo-overview-page.tsx";

export const Route = createFileRoute("/kumo/")({
  staticData: {
    page: {
      title: "Kumo",
      description: "A page-by-page reference for the Kumo design system.",
      section: "kumo",
    },
  },
  component: KumoOverviewRoute,
});

function KumoOverviewRoute() {
  return <KumoOverviewPage />;
}
