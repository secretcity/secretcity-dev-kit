import { createFileRoute } from "@tanstack/react-router";
import { PatternsDetailPage } from "../pages/patterns-detail-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/patterns/detail")({
  staticData: { page: pageFor("/patterns/detail") },
  component: PatternsDetailPage,
});
