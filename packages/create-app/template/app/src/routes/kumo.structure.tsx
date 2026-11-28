import { createFileRoute } from "@tanstack/react-router";
import { KumoStructurePage } from "../pages/kumo-structure-page.tsx";

export const Route = createFileRoute("/kumo/structure")({
  staticData: {
    page: {
      title: "Structure",
      description: "Responsive grids, cards, surfaces, and flow diagrams.",
      section: "kumo",
    },
  },
  component: KumoStructureRoute,
});

function KumoStructureRoute() {
  return <KumoStructurePage />;
}
