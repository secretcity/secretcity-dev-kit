import { createFileRoute } from "@tanstack/react-router";
import { GuidesPage } from "../pages/guides-pages.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/guides/")({
  staticData: { page: pageFor("/guides") },
  component: GuidesPage,
});
