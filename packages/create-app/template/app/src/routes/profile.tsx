import { createFileRoute } from "@tanstack/react-router";
import { useAppState } from "../lib/app-state.tsx";
import { AppProfilePage } from "../pages/app-profile-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/profile")({
  staticData: { page: pageFor("/profile") },
  component: ProfileRoute,
});

function ProfileRoute() {
  const { profile, colorMode, setColorMode } = useAppState();
  return (
    <AppProfilePage profile={profile} onColorModeChange={setColorMode} colorMode={colorMode} />
  );
}
