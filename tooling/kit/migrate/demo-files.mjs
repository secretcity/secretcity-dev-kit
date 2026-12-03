// The demo files the 1.x kit shipped in `apps/web/src` and 2.0 removed: the pattern, guide, colour,
// Kumo and shell pages (moved to the reference site in `apps/reference`), the landing page and the
// sample data they share. An app that imports one of these would break at `copier update`, so the
// migration copies what it imports into a folder the app owns first.
// Paths are relative to `apps/web/src`. A test checks the list against the release.
export const DEMO_FILES = [
  "lib/pattern-samples.ts",
  "pages/colour-page.tsx",
  "pages/components-page.tsx",
  "pages/guides-pages.tsx",
  "pages/kumo-components-page.tsx",
  "pages/kumo-metrics-page.test.ts",
  "pages/kumo-metrics-page.tsx",
  "pages/kumo-navigation-page.tsx",
  "pages/kumo-overview-page.tsx",
  "pages/kumo-structure-page.tsx",
  "pages/kumo-themes-page.tsx",
  "pages/landing-page.tsx",
  "pages/pattern-parts.tsx",
  "pages/patterns-charts-page.tsx",
  "pages/patterns-flows-page.tsx",
  "pages/patterns-overview-page.tsx",
  "pages/patterns-pages.test.tsx",
  "pages/patterns-service-detail-page.tsx",
  "pages/patterns-services-page.tsx",
  "pages/patterns-status-page.tsx",
  "pages/shell-page.tsx",
  "routes/colour.tsx",
  "routes/components.tsx",
  "routes/guides.data-display.choosing-a-chart.tsx",
  "routes/guides.data-display.index.tsx",
  "routes/guides.index.tsx",
  "routes/kumo.components.tsx",
  "routes/kumo.index.tsx",
  "routes/kumo.metrics.tsx",
  "routes/kumo.navigation.tsx",
  "routes/kumo.structure.tsx",
  "routes/kumo.themes.tsx",
  "routes/patterns.charts.tsx",
  "routes/patterns.flows.tsx",
  "routes/patterns.index.tsx",
  "routes/patterns.services.index.tsx",
  "routes/patterns.services.service-a.tsx",
  "routes/patterns.status.tsx",
  "routes/shell.tsx",
];

/** Where a copied demo file goes: a folder the app owns (`apps/web/src/app/` in `kit-app.json`). */
export const DEMO_COPY_FOLDER = "apps/web/src/app/demo";
