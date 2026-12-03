import { createFileRoute } from "@tanstack/react-router";
import { APP_NAME } from "../brand.ts";
import { LandingPage } from "../pages/landing-page.tsx";

export const Route = createFileRoute("/")({
  staticData: {
    page: {
      title: "Home",
      description:
        "The reference site's landing page: the patterns of the design system, the principles behind them and where to start.",
      frame: "site",
    },
  },
  component: HomeRoute,
});

function HomeRoute() {
  return <LandingPage applicationTitle={APP_NAME} />;
}
