import { createFileRoute } from "@tanstack/react-router";
import { PatternsServiceDetailPage } from "../pages/patterns-service-detail-page.tsx";

export const Route = createFileRoute("/patterns/services/service-a")({
  staticData: {
    page: {
      title: "Service A",
      description:
        "One thing in depth: its state, figures, latency against target, the rollout, 90 days and its history.",
      pattern: "service-detail",
    },
  },
  component: PatternsServiceDetailPage,
});
