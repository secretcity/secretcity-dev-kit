import { createFileRoute } from "@tanstack/react-router";
import { useAppState } from "../lib/app-state.tsx";
import { LandingPage } from "../pages/landing-page.tsx";

export const Route = createFileRoute("/")({
  staticData: {
    page: {
      title: "Home",
      description:
        "The kit's landing page: the patterns of the design system, the principles behind them and where to start.",
      frame: "site",
    },
  },
  component: HomeRoute,
});

function HomeRoute() {
  const { settings } = useAppState();
  return <LandingPage applicationTitle={settings.applicationTitle} />;
}
