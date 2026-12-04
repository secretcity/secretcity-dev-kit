import { createFileRoute } from "@tanstack/react-router";
import { PatternsStatusPage } from "../pages/patterns-status-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/patterns/status")({
  staticData: { page: pageFor("/patterns/status") },
  component: PatternsStatusPage,
});
