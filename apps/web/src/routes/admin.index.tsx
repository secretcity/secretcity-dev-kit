import { createFileRoute } from "@tanstack/react-router";
import { AdminHomePage } from "../pages/admin-home-page.tsx";

export const Route = createFileRoute("/admin/")({
  staticData: {
    page: {
      title: "Administration",
      description: "Manage application users and presentation.",
      section: "admin",
    },
  },
  component: AdminHomeRoute,
});

function AdminHomeRoute() {
  return <AdminHomePage />;
}
