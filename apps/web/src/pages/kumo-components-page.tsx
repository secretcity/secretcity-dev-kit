import { useState } from "react";
import {
  AbsentBadge,
  ChangeBadge,
  EmptyState,
  HealthBadge,
  InfoBadge,
  KindBadge,
  SeverityBadge,
} from "@secretcity/ui";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { Select } from "@cloudflare/kumo/components/select";
import { Switch } from "@cloudflare/kumo/components/switch";
import { APP_NAME, APP_THEME_LABEL } from "../brand.ts";
import { Table } from "@cloudflare/kumo/components/table";

/** Shows common Kumo action, status, form, and data-table components. */
export function KumoComponentsPage() {
  const [sampleOption, setSampleOption] = useState(false);
  return (
    <section aria-labelledby="kumo-components" className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h2 className="text-h2 text-ink" id="kumo-components">
          Components
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-ink-muted">
          Reuse Kumo controls for consistent accessible actions, status, forms, and application
          data. This page keeps the examples interactive where it is useful and read-only otherwise.
        </p>
      </div>

      <section className="grid gap-4 xl:grid-cols-2">
        <LayerCard className="flex flex-col gap-5 p-5">
          <div>
            <h3 className="font-semibold text-ink">Actions and status</h3>
            <p className="text-sm text-ink-muted">
              Choose action variants by intent and use semantic status badges.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary">Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="outline">Outline</Button>
            <Button variant="ghost">Ghost</Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <HealthBadge health="healthy" />
            <HealthBadge health="degraded" />
            <HealthBadge health="down" />
            <SeverityBadge severity="P2" />
            <InfoBadge>Information</InfoBadge>
            <ChangeBadge>In review</ChangeBadge>
            <AbsentBadge>Not started</AbsentBadge>
          </div>
        </LayerCard>

        <LayerCard className="flex flex-col gap-5 p-5">
          <div>
            <h3 className="font-semibold text-ink">Form controls</h3>
            <p className="text-sm text-ink-muted">
              Kumo fields include labels and support the same semantic theme tokens.
            </p>
          </div>
          <Input label="Application title" value={APP_NAME} readOnly />
          <Select
            label="Theme preset"
            value="secretcity"
            items={{ secretcity: `${APP_THEME_LABEL} theme`, kumo: "Kumo" }}
            onValueChange={() => undefined}
          />
          <div className="flex items-center [&_label]:inline-flex [&_label]:min-h-6 [&_label]:items-center">
            <Switch
              checked={sampleOption}
              onCheckedChange={setSampleOption}
              label="Enable sample option"
            />
          </div>
        </LayerCard>
      </section>

      <LayerCard className="overflow-hidden p-0">
        <div className="border-b border-line px-5 py-4">
          <h3 className="font-semibold text-ink">Data table</h3>
          <p className="text-sm text-ink-muted">
            Use semantic table primitives for administrative and product data.
          </p>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.Head>Element</Table.Head>
                <Table.Head>Purpose</Table.Head>
                <Table.Head>Status</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              <Table.Row>
                <Table.Cell className="font-medium text-ink">Users</Table.Cell>
                <Table.Cell>Display name, email, role</Table.Cell>
                <Table.Cell>
                  <KindBadge>D1-backed</KindBadge>
                </Table.Cell>
              </Table.Row>
              <Table.Row>
                <Table.Cell className="font-medium text-ink">Theme settings</Table.Cell>
                <Table.Cell>Application title and {APP_THEME_LABEL} or Kumo appearance</Table.Cell>
                <Table.Cell>
                  <KindBadge>D1-backed</KindBadge>
                </Table.Cell>
              </Table.Row>
            </Table.Body>
          </Table>
        </div>
      </LayerCard>

      <LayerCard className="p-5">
        <h3 className="font-semibold text-ink">Empty state</h3>
        <p className="mb-4 text-sm text-ink-muted">
          Use an empty state when a list has no records rather than leaving the user with a blank
          panel.
        </p>
        <EmptyState
          headingLevel={3}
          title="No recent activity"
          description="New activity will appear here when this application starts processing requests."
        />
      </LayerCard>
    </section>
  );
}
