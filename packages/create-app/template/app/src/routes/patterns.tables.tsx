import { createFileRoute } from "@tanstack/react-router";
import { PatternsTablesPage } from "../pages/patterns-tables-page.tsx";
import { pageFor } from "../lib/site-map.ts";

export const Route = createFileRoute("/patterns/tables")({
  staticData: { page: pageFor("/patterns/tables") },
  component: PatternsTablesPage,
});
