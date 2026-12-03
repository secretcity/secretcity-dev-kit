import { KindBadge } from "@secretcity/ui";
import { useState } from "react";
import { Breadcrumbs } from "@cloudflare/kumo/components/breadcrumbs";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Tabs } from "@cloudflare/kumo/components/tabs";

const exampleTabs = [
  { value: "overview", label: "Overview" },
  { value: "activity", label: "Activity" },
  { value: "settings", label: "Settings" },
];

/** Demonstrates the navigation patterns used by the Kumo workspace. */
export function KumoNavigationPage() {
  const [activeTab, setActiveTab] = useState("overview");

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-2">
        <h2 className="text-2xl font-semibold tracking-tight text-ink">Navigation patterns</h2>
        <p className="max-w-3xl text-sm leading-6 text-ink-muted">
          The base uses Kumo Sidebar menus for nested routes, Kumo Tabs with link rendering for
          horizontal section navigation, and local tabs or breadcrumbs inside a page.
        </p>
      </section>

      <LayerCard className="flex flex-col gap-4 p-5">
        <div>
          <h3 className="font-semibold text-ink">Breadcrumbs</h3>
          <p className="text-sm text-ink-muted">
            Use breadcrumbs when users need to move back through a deeper content hierarchy.
          </p>
        </div>
        <Breadcrumbs size="sm">
          <Breadcrumbs.Link href="/">Workspace</Breadcrumbs.Link>
          <Breadcrumbs.Separator />
          <Breadcrumbs.Link href="/kumo">Kumo</Breadcrumbs.Link>
          <Breadcrumbs.Separator />
          <Breadcrumbs.Current>Navigation</Breadcrumbs.Current>
        </Breadcrumbs>
      </LayerCard>

      <LayerCard className="flex flex-col gap-3 p-5">
        <div>
          <h3 className="font-semibold text-ink">Link-based section tabs</h3>
          <p className="text-sm leading-6 text-ink-muted">
            The horizontal bar above uses Kumo Tabs with `nativeButton: false` and a custom anchor
            render. Each tab is a real route and the current route selects the underline.
          </p>
        </div>
        <pre className="overflow-x-auto rounded-none bg-surface-raised p-4 text-xs text-ink">
          <code>{`<Tabs
  variant="underline"
  selectedValue={currentPath}
  tabs={[
    {
      value: "/kumo",
      label: "Overview",
      nativeButton: false,
      render: (props) => <a {...props} href="/kumo" />,
    },
  ]}
/>`}</code>
        </pre>
      </LayerCard>

      <LayerCard className="flex flex-col gap-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-ink">In-page tabs</h3>
            <p className="text-sm text-ink-muted">
              Use tabs for related panels that belong to the same route.
            </p>
          </div>
          <KindBadge>{activeTab}</KindBadge>
        </div>
        <Tabs
          variant="underline"
          tabs={exampleTabs}
          value={activeTab}
          onValueChange={setActiveTab}
        />
        <div className="rounded-none bg-surface-raised p-4 text-sm text-ink">
          {activeTab === "overview" && "Overview content stays on this page while the tab changes."}
          {activeTab === "activity" && "Activity content can show recent events or metrics."}
          {activeTab === "settings" && "Settings content can expose contextual configuration."}
        </div>
      </LayerCard>

      <LayerCard className="flex flex-col gap-3 p-5">
        <h3 className="font-semibold text-ink">Nested sidebar shape</h3>
        <p className="text-sm leading-6 text-ink-muted">
          The live sidebar at left uses Kumo MenuItem and MenuSub primitives to keep route hierarchy
          visible while preserving normal link behavior.
        </p>
        <pre className="overflow-x-auto rounded-none bg-surface-raised p-4 text-xs text-ink">
          <code>{`<Sidebar.MenuItem>
  <Sidebar.MenuButton href="/kumo">Kumo</Sidebar.MenuButton>
  <Sidebar.MenuSub>
    <Sidebar.MenuSubButton href="/kumo/structure">Structure</Sidebar.MenuSubButton>
    <Sidebar.MenuSubButton href="/kumo/components">Components</Sidebar.MenuSubButton>
  </Sidebar.MenuSub>
</Sidebar.MenuItem>`}</code>
        </pre>
      </LayerCard>
    </div>
  );
}
