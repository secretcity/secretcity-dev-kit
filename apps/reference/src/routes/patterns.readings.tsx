import { createFileRoute } from "@tanstack/react-router";
import { ReadingsPage, readSelection } from "../pages/patterns-readings-page.tsx";

export const Route = createFileRoute("/patterns/readings")({
  staticData: {
    page: {
      title: "Service health",
      description: "Response times by minute · 09:00–09:30 AEDT · Sample data",
      pattern: "readings",
    },
  },
  validateSearch: readSelection,
  component: ReadingsRoute,
});

function ReadingsRoute() {
  const selection = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <ReadingsPage
      selection={selection}
      change={(search) => {
        void navigate({ search, replace: true, resetScroll: false });
      }}
    />
  );
}
