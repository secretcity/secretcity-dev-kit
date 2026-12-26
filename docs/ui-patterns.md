# UI patterns

<!-- summary: Nine recipes for screens -->

Nine recipes for the screens an app most often needs. Each is short enough to paste into a route of your own app, then change. An app made from the kit does not carry the reference site, so the full pages live on https://kit.secretcity.dev, which always shows the latest release. The sample data there (Service A to M, regions by compass point) is for looking at, never for copying into an app.

Release tag: `v2.1.1`. Every source link below is pinned to this tag. The release change bumps it here and in the three skills that link the site (`add-page`, `use-pattern-pages`, `ui-guidelines`); a test checks that the tag is the same everywhere.

Before you use a recipe, read the rules in [`ui-guidelines`](../skills/ui-guidelines/SKILL.md): colour comes from tokens and wrappers, never a literal, and the theme red appears once per view. Steps for adding the route, the navigation entry and the test are in [`add-page`](../skills/add-page/SKILL.md).

## 1. Dashboard with stat tiles and a chart

Use it for a summary view: what is the state, how is it trending, is anything waiting on the person.

```tsx
import { StatTile, LineChart, NeedsYouStrip, SINGLE_SERIES_COLOUR } from "@secretcity/ui";
import { renderRouterLink } from "../lib/router-link.tsx";

<div className="flex flex-col gap-6">
  <NeedsYouStrip items={[<a href="/orders">Approve 2 orders</a>]} />
  <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr))]">
    <StatTile
      label="Orders"
      value="412"
      delta={{ direction: "up", text: "6% on last week" }}
      trend={last24}
      href="/orders"
      renderLink={renderRouterLink}
    />
    <StatTile label="Queue depth" inactive="Lights up when the queue reports its first count." />
  </div>
  <section className="sc-card" aria-label="Orders per hour">
    <LineChart
      label="Orders per hour"
      labels={hours}
      unit=" /h"
      series={[{ name: "Orders", colour: SINGLE_SERIES_COLOUR, values: last24 }]}
    />
  </section>
</div>;
```

Page: https://kit.secretcity.dev/patterns. Source: https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/patterns-overview-page.tsx

## 2. List page with a sortable table

Use it for any collection of rows. Keep the filter text and sort in typed search parameters (see `add-page`).

```tsx
import { Table } from "@cloudflare/kumo/components/table";
import { EmptyState, HealthBadge } from "@secretcity/ui";

{
  rows.length === 0 ? (
    <EmptyState title="No orders match" description="Clear the filter to see every order." />
  ) : (
    <Table>
      <Table.Header>
        <Table.Row>
          <Table.Head>Order</Table.Head>
          <Table.Head>State</Table.Head>
        </Table.Row>
      </Table.Header>
      <Table.Body>
        {rows.map((row) => (
          <Table.Row key={row.id}>
            <Table.Cell className="font-medium text-ink">{row.name}</Table.Cell>
            <Table.Cell>
              <HealthBadge health={row.health} />
            </Table.Cell>
          </Table.Row>
        ))}
      </Table.Body>
    </Table>
  );
}
```

Page: https://kit.secretcity.dev/patterns/services. Source: https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/patterns-services-page.tsx

## 3. Detail page

Use it for one thing in depth: a header with its name and state, its figures, then its history. Link back with breadcrumbs.

```tsx
import { Button } from "@cloudflare/kumo/components/button";
import { Breadcrumbs, HealthBadge, InfoBadge, StatTile } from "@secretcity/ui";
import { renderRouterLink } from "../lib/router-link.tsx";

<div className="flex flex-col gap-6">
  <Breadcrumbs
    renderLink={renderRouterLink}
    crumbs={[{ label: "Orders", href: "/orders" }, { label: order.name }]}
  />
  <section className="sc-card" aria-label={order.name}>
    <h2 className="m-0 text-h2">{order.name}</h2>
    <div className="flex flex-wrap gap-2">
      <HealthBadge health="healthy" />
      <InfoBadge>Tier 1</InfoBadge>
    </div>
    <Button variant="primary">Approve</Button>
  </section>
  <StatTile label="Items" value="1,204" />
</div>;
```

Page: https://kit.secretcity.dev/patterns/services/service-a. Source: https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/patterns-service-detail-page.tsx

## 4. Form with validation

Use it for any input. Labels sit above fields, you validate on submit, and each message appears under its field.

```tsx
import type { FormEvent } from "react";
import { Button } from "@cloudflare/kumo/components/button";
import { Input } from "@cloudflare/kumo/components/input";

const submit = (event: FormEvent) => {
  event.preventDefault();
  const found: { name?: string } = {};
  if (name.trim() === "") found.name = "Enter the name.";
  setErrors(found);
  if (Object.keys(found).length === 0) void save(name);
};

<form className="flex max-w-[28rem] flex-col gap-4" noValidate onSubmit={submit}>
  <Input
    label="Name"
    value={name}
    onChange={(e) => setName(e.target.value)}
    {...(errors.name ? { error: errors.name } : {})}
  />
  <Button type="submit" variant="primary">
    Save
  </Button>
</form>;
```

Page: https://kit.secretcity.dev/components. Source: https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/components-page.tsx

## 5. Status badge set and standard forms

Use it whenever something is labelled, counted or in a state. Pick the wrapper by what the fact is, never the colour. Names, numbers, durations and times have one standard form each.

```tsx
import { HealthBadge, SeverityBadge, VersionBadge, ChangeBadge, AbsentBadge, NeedsYouBadge,
  Value, Duration, Time } from "@secretcity/ui";

<HealthBadge health="degraded" />        {/* good or bad now: green, yellow, red */}
<SeverityBadge severity="P1" />          {/* how bad */}
<VersionBadge version={4} />             {/* information: blue */}
<ChangeBadge fresh>New</ChangeBadge>     {/* change: violet */}
<AbsentBadge>No data</AbsentBadge>       {/* nothing yet: outline */}
<NeedsYouBadge count={2} />              {/* waits on the person: the one theme red */}
<Value unit="ms" value={238} /> <Duration seconds={88} /> <Time at={updatedAt} now={now} />
```

Page: https://kit.secretcity.dev/components. Source: https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/components-page.tsx

## 6. Empty, error and warning states

Use `EmptyState` wherever a list or page can be empty, and `Callout` or `PostureBanner` where something went wrong. Say what is missing and what to do about it. A view spends the theme red once: the critical callout below is that one use, so the action beside it is the solid ink `primary` button, not `BrandButton`.

```tsx
import { Button } from "@cloudflare/kumo/components/button";
import { Callout, EmptyState } from "@secretcity/ui";
import { Plus } from "@phosphor-icons/react";

<EmptyState title="No invoices yet" description="Add the first invoice to start the list."
  action={<Button variant="primary" icon={<Plus aria-hidden />}>Add invoice</Button>} />
<Callout kind="critical" title="The invoice could not be saved">
  The server did not answer. Try again, and tell an admin if it keeps failing.
</Callout>
```

Page: https://kit.secretcity.dev/shell. Source: https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/shell-page.tsx

## 7. Settings page with tabs

Use it when one page holds several related groups of settings. The current tab lives in a search parameter, so a link opens the right tab.

```tsx
import { Tabs } from "@cloudflare/kumo/components/tabs";

<Tabs
  variant="underline"
  value={tab}
  tabs={[
    { value: "general", label: "General" },
    { value: "access", label: "Access" },
  ]}
  onValueChange={(value) => {
    if (value === "general" || value === "access") onTabChange(value);
  }}
/>;
```

Read the tab with `Route.useSearch()` and a Zod `validateSearch` that falls back with `.catch("general")`, as the starter's `apps/web/src/routes/admin.users.tsx` does.

Page: https://kit.secretcity.dev/kumo/navigation. Source: https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/kumo-navigation-page.tsx

## 8. Navigation entry in the shell

Use it to give a page a place in the left rail. Add a group to `appNavigation` in `apps/web/src/app/navigation.ts`, the app's own file; the kit puts its groups above Administration. Never edit `apps/web/src/lib/navigation.ts`: it is the kit's, and the next release would overwrite it. A page that belongs to one of the app's areas is another item in that area's group.

```ts
import { ChartLineUp } from "@phosphor-icons/react";
import type { PrimaryNavGroup } from "@secretcity/ui";

export const appNavigation: readonly PrimaryNavGroup[] = [
  {
    label: "Reports",
    items: [{ href: "/reports", label: "Reports", icon: ChartLineUp, activePrefix: "/reports" }],
  },
];
```

Page: https://kit.secretcity.dev/shell. Source: https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/shell-page.tsx

## 9. Linked readings

Use [service health](https://kit.secretcity.dev/patterns/readings) (registry ID `readings`) when someone needs to find which records explain a change. Start from the pinned [page](https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/patterns-readings-page.tsx), [route](https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/routes/patterns.readings.tsx) and [plot styles](https://github.com/secretcity/secretcity-dev-kit/blob/v2.1.1/apps/reference/src/pages/patterns-readings.css). Keep the route and styles in app-owned paths. Replace the fixture, permissions, timestamps, targets and recovery action with your own.

```tsx
import { ReadingFrame, ReadingList } from "@secretcity/ui";
import "@secretcity/ui/reading-dashboard.css";

// Inside your page, derive each row and the plot from the same validated selection.
const rows = readingsAt(minute);
return (
  <ReadingFrame visual={plot(service, minute)} summary={moments}>
    <ReadingList
      title={heading(minute)}
      rows={rows}
      selectedId={service}
      detailOpen={detail}
      onInspect={(row) => choose(minute, row.id, true)}
      onDismiss={() => choose(minute, service, false)}
      renderDetail={(row) => evidence(row, minute)}
    />
  </ReadingFrame>
);
```

With the sample, choose 09:19 and filter to Service B. Its value in the list, plot and detail must agree. At 09:26 the collection failed. Offer the last complete minute explicitly. A tooltip that changes while rows silently show the latest minute gives the wrong answer. A missing reading says nothing about whether the service is down.

Use the named list and time buttons without a pointer. Check Arrow keys, Enter, Escape, restored focus, retained filters, reduced motion and the deep link at both widths in both modes. Keep the plot optional. Enable `searchShortcut` only when the host has no command shortcut.
