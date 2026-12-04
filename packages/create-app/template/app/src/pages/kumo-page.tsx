import { AppLink } from "../lib/router-link.tsx";
import type { AppColorMode, AppThemePreset } from "../lib/app-settings.ts";
import { KumoComponentsPage } from "./kumo-components-page.tsx";
import { KumoMetricsPage } from "./kumo-metrics-page.tsx";
import { KumoNavigationPage } from "./kumo-navigation-page.tsx";
import { KumoStructurePage } from "./kumo-structure-page.tsx";

const SECTIONS = [
  { id: "kumo-structure", label: "Structure" },
  { id: "kumo-navigation", label: "Navigation" },
  { id: "kumo-components", label: "Components" },
  { id: "kumo-metrics", label: "Graphics and metrics" },
] as const;

/**
 * Kumo in place, themed by the kit: one page, one section per kind of component. After a Kumo
 * upgrade this is the page to check in light and dark, in both themes. The theme's colour tokens
 * are on the colour guide.
 */
export function KumoPage({
  colorMode,
  themePreset,
}: {
  readonly colorMode: AppColorMode;
  readonly themePreset: AppThemePreset;
}) {
  return (
    <div className="flex flex-col gap-12">
      <nav aria-label="On this page" className="small flex flex-wrap gap-x-4 gap-y-1">
        {SECTIONS.map((section) => (
          <AppLink
            className="text-ink underline decoration-line-strong"
            href={`#${section.id}`}
            key={section.id}
          >
            {section.label}
          </AppLink>
        ))}
        <AppLink className="text-ink underline decoration-line-strong" href="/guides/colour">
          Theme colours
        </AppLink>
      </nav>
      <KumoStructurePage />
      <KumoNavigationPage />
      <KumoComponentsPage />
      <KumoMetricsPage colorMode={colorMode} themePreset={themePreset} />
    </div>
  );
}
