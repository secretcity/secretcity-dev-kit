import { createFileRoute, redirect } from "@tanstack/react-router";

// There is no admin hub: the admin pages share a sub-navigation, so `/admin` opens the first.
export const Route = createFileRoute("/admin/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/users", search: { tab: "directory" }, replace: true });
  },
});
