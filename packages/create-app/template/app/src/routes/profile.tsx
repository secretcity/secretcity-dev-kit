import { createFileRoute } from "@tanstack/react-router";
import { useAppState } from "../lib/app-state.tsx";
import { AppProfilePage } from "../pages/app-profile-page.tsx";

export const Route = createFileRoute("/profile")({
  staticData: {
    page: {
      title: "Your profile",
      description: "Manage your app display name and personal settings.",
    },
  },
  component: ProfileRoute,
});

function ProfileRoute() {
  const { profile, colorMode, setColorMode } = useAppState();
  return (
    <AppProfilePage profile={profile} onColorModeChange={setColorMode} colorMode={colorMode} />
  );
}
