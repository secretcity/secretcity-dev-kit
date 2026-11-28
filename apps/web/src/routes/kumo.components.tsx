import { createFileRoute } from "@tanstack/react-router";
import { KumoComponentsPage } from "../pages/kumo-components-page.tsx";

export const Route = createFileRoute("/kumo/components")({
  staticData: {
    page: {
      title: "Components",
      description: "Common actions, status, form controls, and tables.",
      section: "kumo",
    },
  },
  component: KumoComponentsRoute,
});

function KumoComponentsRoute() {
  return <KumoComponentsPage />;
}
