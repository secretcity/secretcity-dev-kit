import { createFileRoute } from "@tanstack/react-router";
import { useAppState } from "../lib/app-state.tsx";
import { KumoMetricsPage } from "../pages/kumo-metrics-page.tsx";

export const Route = createFileRoute("/kumo/metrics")({
  staticData: {
    page: {
      title: "Graphics and metrics",
      description: "Kumo meters, metric cards, and time-series charts.",
      section: "kumo",
    },
  },
  component: KumoMetricsRoute,
});

function KumoMetricsRoute() {
  const { colorMode, settings } = useAppState();
  return <KumoMetricsPage colorMode={colorMode} themePreset={settings.themePreset} />;
}
