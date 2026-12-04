import { createFileRoute } from "@tanstack/react-router";
import { ColourPage } from "../pages/colour-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/guides/colour")({
  staticData: { page: pageFor("/guides/colour") },
  component: ColourPage,
});
