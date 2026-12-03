import { InfoBadge, KindBadge } from "@secretcity/ui";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Table } from "@cloudflare/kumo/components/table";

/**
 * Who gets each app role, as the Worker's `APP_ROLES` declares them (from `service.yaml` `access`):
 * addresses first, and optionally your identity provider's groups.
 */
export interface RoleGroups {
  readonly adminEmails: readonly string[];
  readonly memberEmails: readonly string[];
  readonly adminGroups: readonly string[];
  readonly memberGroups: readonly string[];
}

function parseStringList(value: unknown): readonly string[] | undefined {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string")
    ? value
    : undefined;
}

/** Parses the `roles` object `/api/admin/users` returns. */
export function parseRoleGroups(value: unknown): RoleGroups | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const list = (key: string) =>
    key in value ? parseStringList((value as Record<string, unknown>)[key]) : undefined;
  const adminEmails = list("adminEmails");
  const memberEmails = list("memberEmails");
  const adminGroups = list("adminGroups");
  const memberGroups = list("memberGroups");
  return adminEmails && memberEmails && adminGroups && memberGroups
    ? { adminEmails, memberEmails, adminGroups, memberGroups }
    : undefined;
}

const userRoles = [
  {
    role: "admin",
    label: "Administrator",
    capabilities: [
      "Open administration pages",
      "View the user directory",
      "Change theme and title",
    ],
  },
  {
    role: "member",
    label: "Member",
    capabilities: ["Open workspace pages", "Read app settings", "No administration routes"],
  },
] as const;

function GroupList({ groups }: { readonly groups: readonly string[] | undefined }) {
  if (!groups) return <span className="text-sm text-ink-muted">Loading…</span>;
  if (groups.length === 0) return <span className="text-sm text-ink-muted">None</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {groups.map((group) => (
        <KindBadge key={group}>{group}</KindBadge>
      ))}
    </div>
  );
}

/** Explains the app roles and who gets them. */
export function AdminUserRolesPage({ roleGroups }: { readonly roleGroups: RoleGroups | null }) {
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className="text-2xl font-semibold tracking-tight text-ink">Application roles</h2>
        <p className="max-w-3xl text-sm leading-6 text-ink-muted">
          Cloudflare Access proves the identity at the edge and the Worker verifies its JWT. On
          every request the Worker then looks the person&apos;s address up in the lists below and
          applies one of these roles. Someone on no list is refused.
        </p>
      </section>

      <LayerCard className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>Role</Table.Head>
                <Table.Head>Access level</Table.Head>
                <Table.Head>Addresses</Table.Head>
                <Table.Head>Identity provider groups</Table.Head>
                <Table.Head>Capabilities</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {userRoles.map((item) => (
                <Table.Row key={item.role}>
                  <Table.Cell>
                    <InfoBadge current={item.role === "admin"}>{item.role}</InfoBadge>
                  </Table.Cell>
                  <Table.Cell className="font-medium text-ink">{item.label}</Table.Cell>
                  <Table.Cell>
                    <GroupList
                      groups={
                        roleGroups
                          ? item.role === "admin"
                            ? roleGroups.adminEmails
                            : roleGroups.memberEmails
                          : undefined
                      }
                    />
                  </Table.Cell>
                  <Table.Cell>
                    <GroupList
                      groups={
                        roleGroups
                          ? item.role === "admin"
                            ? roleGroups.adminGroups
                            : roleGroups.memberGroups
                          : undefined
                      }
                    />
                  </Table.Cell>
                  <Table.Cell>
                    <ul className="list-inside list-disc space-y-1 text-sm text-ink-muted">
                      {item.capabilities.map((capability) => (
                        <li key={capability}>{capability}</li>
                      ))}
                    </ul>
                  </Table.Cell>
                </Table.Row>
              ))}
            </Table.Body>
          </Table>
        </div>
      </LayerCard>

      <LayerCard className="flex flex-col gap-2 p-5">
        <h3 className="font-semibold text-ink">Managed in service.yaml</h3>
        <p className="text-sm leading-6 text-ink-muted">
          This app has no invitations and no first-user administrator. To give someone access, or
          change their role, edit the lists in <code>service.yaml</code> <code>access</code> and
          merge the change into <code>main</code> through a pull request. Then a person runs{" "}
          <code>vp run infra:plan</code> and <code>vp run infra:apply &lt;code&gt;</code>, which
          plan from a fresh clone of <code>main</code>; Access and the app both pick it up. Group
          lists apply only when people sign in through an identity provider that sends groups.
        </p>
      </LayerCard>
    </div>
  );
}
