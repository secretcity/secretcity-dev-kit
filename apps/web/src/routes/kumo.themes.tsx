import { createFileRoute } from "@tanstack/react-router";
import { KumoThemesPage } from "../pages/kumo-themes-page.tsx";

export const Route = createFileRoute("/kumo/themes")({
  staticData: {
    page: {
      title: "Themes and tokens",
      description: "Compare the secretcity brand and Kumo themes in light and dark modes.",
      section: "kumo",
    },
  },
  component: KumoThemesRoute,
});

function KumoThemesRoute() {
  return <KumoThemesPage />;
}
