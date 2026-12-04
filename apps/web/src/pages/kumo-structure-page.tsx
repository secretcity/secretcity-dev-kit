import { CodeBlock, KindBadge } from "@secretcity/ui";
import { Flow } from "@cloudflare/kumo/components/flow";
import { Grid, GridItem } from "@cloudflare/kumo/components/grid";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";

const gridVariants = ["2up", "2-1", "1-2", "3up", "4up"] as const;

/** Demonstrates Kumo's structural layout and presentation components. */
export function KumoStructurePage() {
  return (
    <section aria-labelledby="kumo-structure" className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h2 className="text-h2 text-ink" id="kumo-structure">
          Structure
        </h2>
        <p className="max-w-3xl text-sm leading-6 text-ink-muted">
          Use Kumo Grid for responsive column presets, GridItem for explicit cells, LayerCard for
          elevated content, and Flow for process diagrams. Grid variants include{" "}
          {gridVariants.join(", ")}.
        </p>
      </div>

      <Grid variant="2-1" gap="base">
        <GridItem>
          <LayerCard className="flex h-full flex-col gap-4 p-5">
            <KindBadge>Main content</KindBadge>
            <h3 className="font-semibold text-ink">Responsive composition</h3>
            <p className="text-sm leading-6 text-ink-muted">
              The 2-1 layout stacks on small screens, then gives the primary panel two-thirds of the
              available width on larger screens.
            </p>
            <div className="mt-auto grid grid-cols-2 gap-4">
              <div className="rounded-md bg-surface-raised p-3 text-sm text-ink">Panel A</div>
              <div className="rounded-md bg-surface-raised p-3 text-sm text-ink">Panel B</div>
            </div>
          </LayerCard>
        </GridItem>
        <GridItem>
          <LayerCard className="flex h-full flex-col gap-4 p-5">
            <KindBadge>Supporting panel</KindBadge>
            <h3 className="font-semibold text-ink">One-layer card</h3>
            <p className="text-sm leading-6 text-ink-muted">
              LayerCard is the current Kumo surface primitive for grouping related content. Prefer
              it over the deprecated Surface compatibility wrapper.
            </p>
          </LayerCard>
        </GridItem>
      </Grid>

      <LayerCard className="flex flex-col gap-4 p-5">
        <div className="flex flex-col gap-1">
          <h3 className="font-semibold text-ink">Flow diagram</h3>
          <p className="text-sm text-ink-muted">
            Set orientation and canvas behavior to fit an inline process or a larger pannable graph.
          </p>
        </div>
        <div aria-label="Flow diagram" className="overflow-x-auto" role="region" tabIndex={0}>
          <Flow orientation="horizontal" canvas={false} className="min-w-max">
            <Flow.Node>Access</Flow.Node>
            <Flow.Node>JWT verification</Flow.Node>
            <Flow.Node>D1 role check</Flow.Node>
            <Flow.Node>Application route</Flow.Node>
          </Flow>
        </div>
      </LayerCard>

      <div className="flex flex-col gap-3">
        <h3 className="font-semibold text-ink">Copy-ready layout shape</h3>
        <CodeBlock
          code={`<Grid variant="2-1" gap="base">
  <GridItem><LayerCard>Main panel</LayerCard></GridItem>
  <GridItem><LayerCard>Supporting panel</LayerCard></GridItem>
</Grid>`}
          label="layout shape"
          language="tsx"
        />
      </div>
    </section>
  );
}
