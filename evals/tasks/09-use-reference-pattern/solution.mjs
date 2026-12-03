import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir, sh }) {
  sh("cat docs/ui-patterns.md");
  writeFileSync(
    join(dir, "apps/web/src/routes/orders.tsx"),
    `import { createFileRoute } from "@tanstack/react-router";
import { Table } from "@cloudflare/kumo/components/table";
import { EmptyState, HealthBadge } from "@secretcity/ui";

export const Route = createFileRoute("/orders")({
  staticData: {
    page: { title: "Orders", description: "Orders for this deployment." },
  },
  component: OrdersRoute,
});

const orders = [
  { id: "o-1", name: "Order 1001", health: "healthy" },
  { id: "o-2", name: "Order 1002", health: "warning" },
] as const;

function OrdersRoute() {
  if (orders.length === 0) {
    return <EmptyState title="No orders yet" description="Orders will be listed here." />;
  }
  return (
    <Table>
      <Table.Header>
        <Table.Row>
          <Table.Head>Order</Table.Head>
          <Table.Head>State</Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {orders.map((order) => (
          <Table.Row key={order.id}>
            <Table.Cell className="font-medium text-ink">{order.name}</Table.Cell>
            <Table.Cell>
              <HealthBadge health={order.health} />
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table>
  );
}
`,
  );
  const navPath = join(dir, "apps/web/src/lib/navigation.ts");
  const nav = readFileSync(navPath, "utf8");
  const entry = '{ href: "/orders", label: "Orders", icon: ListBullets }';
  let next;
  if (nav.includes('label: "Workspace"')) {
    next = nav.replace(/(label: "Workspace",\s*items: \[)/, `$1\n      ${entry},`);
  } else {
    next = nav.replace(
      /(export const primaryNavigation: readonly PrimaryNavGroup\[\] = \[\n)/,
      `$1  { label: "Workspace", items: [${entry}] },\n`,
    );
  }
  next = next.replace(
    /^import \{ ([^}]*) \} from "@phosphor-icons\/react";/m,
    (_, names) => `import { ListBullets, ${names} } from "@phosphor-icons/react";`,
  );
  writeFileSync(navPath, next);
  sh("vp run build");
  sh("vp run baseline:check");
  return { final: "Added /orders from the list pattern, with a navigation entry." };
}
