import { createFileRoute } from "@tanstack/react-router";
import { FRAME_SETTINGS } from "../frame-settings.ts";
import { useAppState } from "../lib/app-state.tsx";
import { AdminAssistantPage } from "../pages/admin-assistant-page.tsx";

export const Route = createFileRoute("/admin/assistant")({
  staticData: {
    page: {
      title: "Assistant",
      description: "Turn the assistant panel on or off for everyone using this app.",
      section: "admin",
    },
  },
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
