import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { useAppState } from "../lib/app-state.tsx";
import { ADMIN_THEME_TABS, AdminThemePage } from "../pages/admin-theme-page.tsx";
import { pageFor } from "../lib/site-map.ts";

// `?tab=preset` opens the Theme tab; anything else falls back to Branding.
const searchSchema = z.object({ tab: z.enum(ADMIN_THEME_TABS).catch("branding") });

export const Route = createFileRoute("/admin/theme")({
  staticData: { page: pageFor("/admin/theme") },
  validateSearch: searchSchema,
  component: AdminThemeRoute,
});

function AdminThemeRoute() {
  const { settings, setSettings } = useAppState();
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AdminThemePage
      settings={settings}
      onSettingsSaved={setSettings}
      tab={tab}
      onTabChange={(next) => void navigate({ search: { tab: next } })}
    />
  );
}
