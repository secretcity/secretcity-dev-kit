import { createFileRoute } from "@tanstack/react-router";
import { KumoNavigationPage } from "../pages/kumo-navigation-page.tsx";

export const Route = createFileRoute("/kumo/navigation")({
  staticData: {
    page: {
      title: "Navigation",
      description: "Sidebars, breadcrumbs, tabs, and section navigation.",
      section: "kumo",
    },
  },
  component: KumoNavigationRoute,
});

function KumoNavigationRoute() {
  return <KumoNavigationPage />;
}
