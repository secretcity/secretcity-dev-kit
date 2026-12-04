import { createFileRoute } from "@tanstack/react-router";
import { GuideDataDisplayPage } from "../pages/guides-pages.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/guides/data-display")({
  staticData: { page: pageFor("/guides/data-display") },
  component: GuideDataDisplayPage,
});
