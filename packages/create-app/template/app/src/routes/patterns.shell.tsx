import { createFileRoute } from "@tanstack/react-router";
import { ShellPage } from "../pages/shell-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/patterns/shell")({
  staticData: { page: pageFor("/patterns/shell") },
  component: ShellRoute,
});

function ShellRoute() {
  return <ShellPage />;
}
