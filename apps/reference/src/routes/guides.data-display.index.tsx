import { createFileRoute } from "@tanstack/react-router";
import { GuideDataDisplayPage } from "../pages/guides-pages.tsx";

export const Route = createFileRoute("/guides/data-display/")({
  staticData: {
    page: {
      title: "Data display",
      description: "Show the summary first and keep the detail one step away.",
      frame: "site",
    },
  },
  component: GuideDataDisplayPage,
});
