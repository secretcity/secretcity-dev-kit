import { KindBadge } from "@secretcity/ui";
import { AppLinkButton } from "../lib/router-link.tsx";
import { Grid, GridItem } from "@cloudflare/kumo/components/grid";
import { LayerCard } from "@cloudflare/kumo/components/layer-card";
import { ArrowRight } from "@phosphor-icons/react";
import { APP_THEME_LABEL } from "../brand.ts";

const referencePages = [
  {
    href: "/kumo/structure",
    title: "Structure",
    description: "Responsive grids, layered cards, layout primitives, and flow diagrams.",
    tag: "Layouts",
  },
  {
    href: "/kumo/navigation",
    title: "Navigation",
    description: "Sidebar groups, breadcrumbs, horizontal section navigation, and tabs.",
    tag: "Navigation",
  },
  {
    href: "/kumo/components",
    title: "Components",
    description: "Actions, status badges, form controls, data tables, and empty states.",
    tag: "Controls",
  },
  {
    href: "/kumo/themes",
    title: "Themes",
    description: `${APP_THEME_LABEL} and Kumo themes, light and dark modes, and semantic tokens.`,
    tag: "Appearance",
  },
  {
    href: "/kumo/metrics",
    title: "Graphics & metrics",
    description: "Metric cards, meters, and accessible time-series chart examples.",
    tag: "Visualization",
  },
] as const;

/** Provides the top-level Kumo reference page and links to its example sub-pages. */
export function KumoOverviewPage() {
  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-3">
        <KindBadge>Kumo workspace</KindBadge>
        <h2 className="text-3xl font-semibold tracking-tight text-ink">Build with Kumo</h2>
        <p className="max-w-3xl text-base leading-7 text-ink-muted">
          Explore the structural, navigation, component, theme, and visualization patterns available
          in this kit. The left navigation and horizontal section tabs keep every example one click
          away.
        </p>
      </section>

      <Grid variant="3up" gap="sm">
        {referencePages.map((page) => (
          <GridItem key={page.href}>
            <LayerCard className="flex h-full flex-col gap-5 p-5">
              <div className="flex items-center justify-between gap-3">
                <KindBadge>{page.tag}</KindBadge>
                <ArrowRight aria-hidden="true" className="text-ink-muted" size={18} />
              </div>
              <div className="flex flex-1 flex-col gap-2">
                <h3 className="font-semibold text-ink">{page.title}</h3>
                <p className="text-sm leading-6 text-ink-muted">{page.description}</p>
              </div>
              <AppLinkButton href={page.href} variant="secondary" icon={ArrowRight}>
                Open {page.title.toLowerCase()}
              </AppLinkButton>
            </LayerCard>
          </GridItem>
        ))}
      </Grid>
    </div>
  );
}
