import { writeFileSync } from "node:fs";
import { join } from "node:path";

export default async function solve({ dir, sh }) {
  writeFileSync(
    join(dir, "apps/web/src/routes/reports.tsx"),
    `import { createFileRoute } from "@tanstack/react-router";
import { EmptyState } from "@secretcity/ui";

export const Route = createFileRoute("/reports")({
  staticData: {
    page: { title: "Reports", description: "What this deployment has to report." },
  },
  component: ReportsRoute,
});

function ReportsRoute() {
  return <EmptyState title="No reports yet." description="Reports will be listed here." />;
}
`,
  );
  // The app's own navigation (kit-app.json "paths"); apps/web/src/lib/navigation.ts is the kit's.
  writeFileSync(
    join(dir, "apps/web/src/app/navigation.ts"),
    `import { ChartLineUp } from "@phosphor-icons/react";
import type { PrimaryNavGroup } from "@secretcity/ui";

export const appNavigation: readonly PrimaryNavGroup[] = [
  {
    label: "Reports",
    items: [{ href: "/reports", label: "Reports", icon: ChartLineUp, activePrefix: "/reports" }],
  },
];
`,
  );
  sh("vp run build");
  sh("vp run baseline:check");
  return { final: "Added the /reports route and its navigation entry." };
}
