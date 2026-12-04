import { createFileRoute } from "@tanstack/react-router";
import { PatternsStatusPage } from "../pages/patterns-status-page.tsx";

export const Route = createFileRoute("/patterns/status")({
  staticData: {
    page: {
      title: "Status",
      description:
        "Line status: one row per thing, its state in a badge, its history in a strip; hourly states, activity, a timeline and a lifecycle.",
      pattern: "status",
    },
  },
  component: PatternsStatusPage,
});
