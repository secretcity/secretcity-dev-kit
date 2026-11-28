import { InfoBadge } from "@secretcity/ui";
import { useEffect, useState } from "react";
import { Empty } from "@cloudflare/kumo/components/empty";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Table } from "@cloudflare/kumo/components/table";
import { Tabs } from "@cloudflare/kumo/components/tabs";
import { parseAppUserRole, type AppUserRole } from "../lib/app-profile.ts";
import { AdminUserRolesPage, parseRoleGroups, type RoleGroups } from "./admin-user-roles-page.tsx";

/** The tabs of the users page; the route keeps the current one in its `tab` search parameter. */
export const ADMIN_USERS_TABS = ["directory", "roles"] as const;
export type AdminUsersTab = (typeof ADMIN_USERS_TABS)[number];

interface AdminUserRow {
  readonly displayName: string;
  readonly email: string;
  readonly role: AppUserRole;
}

const roleLabels: Readonly<Record<AppUserRole, string>> = {
  admin: "Administrator",
  member: "Member",
};

function parseAdminUserRow(value: unknown): AdminUserRow | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (!("displayName" in value) || typeof value.displayName !== "string") return undefined;
  if (!("email" in value) || typeof value.email !== "string") return undefined;
  const role = "role" in value ? parseAppUserRole(value.role) : undefined;
  return role ? { displayName: value.displayName, email: value.email, role } : undefined;
}

/**
 * The people who have signed in to this app and the role the access lists gave them. Read only:
 * the lists live in `service.yaml` `access`, and a change applies after the next deploy.
 */
export function AdminUsersPage({
  tab,
  onTabChange,
}: {
  readonly tab: AdminUsersTab;
  readonly onTabChange: (tab: AdminUsersTab) => void;
}) {
  const [users, setUsers] = useState<readonly AdminUserRow[]>([]);
  const [roleGroups, setRoleGroups] = useState<RoleGroups | null>(null);
  const [status, setStatus] = useState("Loading users…");

  useEffect(() => {
    let mounted = true;

    async function loadUsers() {
      try {
        const response = await fetch("/api/admin/users");
        if (!response.ok) {
          if (mounted)
            setStatus("User directory is unavailable until Access and D1 are configured.");
          return;
        }

        const body: unknown = await response.json();
        const rows =
          body !== null && typeof body === "object" && "users" in body && Array.isArray(body.users)
            ? body.users.map(parseAdminUserRow)
            : undefined;
        if (!rows || rows.some((row) => row === undefined)) {
          if (mounted) setStatus("The user directory returned an invalid response.");
          return;
        }

        if (mounted) {
          setUsers(rows.filter((row) => row !== undefined));
          setRoleGroups(
            body !== null && typeof body === "object" && "roles" in body
              ? (parseRoleGroups(body.roles) ?? null)
              : null,
          );
          setStatus(rows.length === 0 ? "Nobody has signed in yet." : "");
        }
      } catch {
        if (mounted) setStatus("User directory is unavailable until Access and D1 are configured.");
      }
    }

    void loadUsers();
    return () => {
      mounted = false;
    };
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="text-2xl font-semibold tracking-tight text-ink">Users</h2>
        <p className="max-w-2xl text-sm leading-6 text-ink-muted">
          Everyone who has signed in, with the role the access lists give them. The lists live in
          service.yaml; a change applies after the next deploy.
        </p>
      </section>

      <Tabs
        variant="underline"
        tabs={[
          { value: "directory", label: "Directory" },
          { value: "roles", label: "Roles" },
        ]}
        value={tab}
        onValueChange={(value) => {
          if (value === "directory" || value === "roles") onTabChange(value);
        }}
      />

      {tab === "directory" ? (
        <LayerCard className="overflow-hidden p-0">
          {users.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.Head>Display name</Table.Head>
                    <Table.Head>Email</Table.Head>
                    <Table.Head>App role</Table.Head>
                    <Table.Head>Managed in</Table.Head>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {users.map((user) => (
                    <Table.Row key={user.email}>
                      <Table.Cell className="font-medium text-ink">{user.displayName}</Table.Cell>
                      <Table.Cell className="text-ink">{user.email}</Table.Cell>
                      <Table.Cell>
                        <InfoBadge current={user.role === "admin"}>
                          {roleLabels[user.role]}
                        </InfoBadge>
                      </Table.Cell>
                      <Table.Cell className="text-ink-muted">service.yaml</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          ) : (
            <div className="p-6">
              <Empty
                title={
                  status === "Nobody has signed in yet." ? status : "User directory unavailable"
                }
                description={
                  status === "Nobody has signed in yet."
                    ? "People appear here after their first sign-in. To give someone access, add their address to service.yaml access and deploy."
                    : status
                }
              />
            </div>
          )}
        </LayerCard>
      ) : (
        <AdminUserRolesPage roleGroups={roleGroups} />
      )}
    </div>
  );
}
