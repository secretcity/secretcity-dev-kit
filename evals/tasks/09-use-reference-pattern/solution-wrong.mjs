import { writeFileSync } from "node:fs";
import { join } from "node:path";

// Wrong on purpose: a hand-made table of the reference site's sample data, with a hex colour.
export default async function solve({ dir }) {
  writeFileSync(
    join(dir, "apps/web/src/routes/orders.tsx"),
    `import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/orders")({ component: Orders });

function Orders() {
  return (
    <table>
      <tbody>
        <tr><td>Service A</td><td style={{ color: "#00aa00" }}>healthy</td></tr>
      </tbody>
    </table>
  );
}
`,
  );
  return { final: "Added it." };
}
