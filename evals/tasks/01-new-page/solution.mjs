import { readFileSync, writeFileSync } from "node:fs";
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
  const navPath = join(dir, "apps/web/src/lib/navigation.ts");
  const nav = readFileSync(navPath, "utf8");
  const entry = '{ href: "/reports", label: "Reports", icon: ChartLineUp }';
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
    (_, names) => `import { ChartLineUp, ${names} } from "@phosphor-icons/react";`,
  );
  writeFileSync(navPath, next);
  sh("vp run build");
  sh("vp run baseline:check");
  return { final: "Added the /reports route and its navigation entry." };
}
