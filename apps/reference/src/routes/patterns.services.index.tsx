import { createFileRoute } from "@tanstack/react-router";
import { PatternsServicesPage } from "../pages/patterns-services-page.tsx";

export const Route = createFileRoute("/patterns/services/")({
  staticData: {
    page: {
      title: "Services",
      description: "Tables: dense, sortable and calm. Colour only where a row needs a look.",
      pattern: "services",
    },
  },
  component: PatternsServicesPage,
});
