import { createFileRoute } from "@tanstack/react-router";
import { GuidesPage } from "../pages/guides-pages.tsx";

export const Route = createFileRoute("/guides/")({
  staticData: {
    page: {
      title: "Guides",
      description: "How to build a page with the kit, from the frame down to a single figure.",
      frame: "site",
    },
  },
  component: GuidesPage,
});
