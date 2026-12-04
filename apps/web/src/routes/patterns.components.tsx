import { createFileRoute } from "@tanstack/react-router";
import { ComponentsPage } from "../pages/components-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/patterns/components")({
  staticData: { page: pageFor("/patterns/components") },
  component: () => <ComponentsPage />,
});
