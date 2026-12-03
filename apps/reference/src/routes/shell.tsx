import { createFileRoute } from "@tanstack/react-router";
import { ShellPage } from "../pages/shell-page.tsx";

export const Route = createFileRoute("/shell")({
  staticData: {
    page: {
      title: "Shell and profile",
      description: "The app shell, avatars and profile components.",
      pattern: "shell",
    },
  },
  component: ShellRoute,
});

function ShellRoute() {
  return <ShellPage />;
}
