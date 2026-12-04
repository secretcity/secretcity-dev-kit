import { createFileRoute } from "@tanstack/react-router";
import { useAppState } from "../lib/app-state.tsx";
import { KumoPage } from "../pages/kumo-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/kumo")({
  staticData: { page: pageFor("/kumo") },
  component: KumoRoute,
});

function KumoRoute() {
  const { colorMode, settings } = useAppState();
  return <KumoPage colorMode={colorMode} themePreset={settings.themePreset} />;
}
