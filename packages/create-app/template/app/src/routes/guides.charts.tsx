import { createFileRoute } from "@tanstack/react-router";
import { GuideChoosingAChartPage } from "../pages/guides-pages.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/guides/charts")({
  staticData: { page: pageFor("/guides/charts") },
  component: GuideChoosingAChartPage,
});
