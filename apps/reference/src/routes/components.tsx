import { createFileRoute } from "@tanstack/react-router";
import { ComponentsPage } from "../pages/components-page.tsx";

export const Route = createFileRoute("/components")({
  staticData: {
    page: {
      title: "Components",
      description:
        "Every badge kind, the standard forms, a form with validation and the asset table, on neutral sample data.",
      pattern: "components",
    },
  },
  component: () => <ComponentsPage />,
});
