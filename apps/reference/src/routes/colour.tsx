import { createFileRoute } from "@tanstack/react-router";
import { ColourPage } from "../pages/colour-page.tsx";

export const Route = createFileRoute("/colour")({
  staticData: {
    page: {
      title: "Colour",
      description:
        "Theme colours against the information palette: every token with its meaning, the scales, where each colour goes, and do and don't.",
      frame: "site",
    },
  },
  component: ColourPage,
});
