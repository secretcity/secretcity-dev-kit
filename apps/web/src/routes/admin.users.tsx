import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { ADMIN_USERS_TABS, AdminUsersPage } from "../pages/admin-users-page.tsx";

// `?tab=roles` opens the Roles tab; anything else falls back to the directory.
const searchSchema = z.object({ tab: z.enum(ADMIN_USERS_TABS).catch("directory") });

export const Route = createFileRoute("/admin/users")({
  staticData: {
    page: {
      title: "Users",
      description: "Who has signed in, and the role the access lists give them.",
      section: "admin",
    },
  },
  validateSearch: searchSchema,
  component: AdminUsersRoute,
});

function AdminUsersRoute() {
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AdminUsersPage tab={tab} onTabChange={(next) => void navigate({ search: { tab: next } })} />
  );
}
