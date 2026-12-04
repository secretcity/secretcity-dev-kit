import { createFileRoute } from "@tanstack/react-router";
import { HomePage } from "../pages/home-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/")({
  staticData: { page: pageFor("/") },
  component: HomePage,
});
