import { createFileRoute } from "@tanstack/react-router";
import { FRAME_SETTINGS } from "../frame-settings.ts";
import { useAppState } from "../lib/app-state.tsx";
import { AdminAssistantPage } from "../pages/admin-assistant-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/admin/assistant")({
  staticData: { page: pageFor("/admin/assistant") },
  component: AdminAssistantRoute,
});

function AdminAssistantRoute() {
  const { assistant, setAssistant } = useAppState();
  return (
    <AdminAssistantPage
      assistant={assistant}
      onAssistantSaved={setAssistant}
      origin={FRAME_SETTINGS.dockOrigin}
    />
  );
}
