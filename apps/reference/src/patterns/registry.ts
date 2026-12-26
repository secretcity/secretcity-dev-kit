/**
 * The one list of the reference site's pattern pages. `/llms.txt`, `/patterns.json` and every
 * page's "Do and don't" and "Code" sections are built from it, and a test holds it to the route
 * tree, to the files it names and to baseline-check: each "don't" is a fixture that its rule must
 * fail. Add a pattern here, give its route file `pattern: "<id>"`, and write the two examples.
 */

/** One example of a pattern: the file that holds it and what it shows. */
export interface PatternExample {
  /** One sentence: what this example does. */
  readonly caption: string;
  /** Repo-relative path of the example's file, under `packages/baseline-check/fixtures/patterns`. */
  readonly file: string;
}

/** The wrong example. It is also a fixture: `baseline-check` must report `rule` as an error on it. */
export interface PatternDont extends PatternExample {
  /** The baseline rule the example breaks, for example `BL-402`. */
  readonly rule: string;
  /** What that rule says, in a sentence. */
  readonly says: string;
}

/** One pattern page of the reference site. */
export interface PatternEntry {
  /** Short and stable; the route file names it as `pattern: "<id>"`. */
  readonly id: string;
  readonly title: string;
  /** One sentence for `llms.txt` and `patterns.json`. */
  readonly summary: string;
  /** The page's address on the site. */
  readonly route: string;
  /** Repo-relative path of the route file. */
  readonly routeFile: string;
  /** Repo-relative paths of the source files the Code view shows (the route file comes first). */
  readonly sources: readonly string[];
  readonly do: PatternExample;
  readonly dont: PatternDont;
  /**
   * Where the examples sit in an app when baseline-check reads them. Default:
   * `apps/web/src/patterns/<id>.<extension of the example>`.
   */
  readonly installAt?: string;
}

const FIXTURES = "packages/baseline-check/fixtures/patterns";
const ROUTES = "apps/reference/src/routes";
const PAGES = "apps/reference/src/pages";

/** Every pattern page, in the order the site lists them. */
export const PATTERNS: readonly PatternEntry[] = [
  {
    id: "overview",
    title: "Overview",
    summary:
      "A dashboard at a glance: what needs you, the overall state, six figures, the map, then the groups.",
    route: "/patterns",
    routeFile: `${ROUTES}/patterns.index.tsx`,
    sources: [`${ROUTES}/patterns.index.tsx`, `${PAGES}/patterns-overview-page.tsx`],
    do: {
      caption: "A tile takes its look from the design tokens.",
      file: `${FIXTURES}/overview.do.css`,
    },
    dont: {
      caption: "Fighting the theme's specificity with !important.",
      file: `${FIXTURES}/overview.dont.css`,
      rule: "BL-405",
      says: "Kumo components are themed, not restyled: no !important in app code.",
    },
  },
  {
    id: "readings",
    title: "Service health",
    summary:
      "Select a minute and inspect the matching service readings, including failed and partial samples.",
    route: "/patterns/readings",
    routeFile: `${ROUTES}/patterns.readings.tsx`,
    sources: [
      `${ROUTES}/patterns.readings.tsx`,
      `${PAGES}/patterns-readings-page.tsx`,
      `${PAGES}/patterns-readings.css`,
    ],
    do: {
      caption: "Read the status for the selected minute and use the typed status control.",
      file: `${FIXTURES}/readings.do.tsx`,
    },
    dont: {
      caption:
        "Always using the latest sample and painting a badge by hand hides a previous failure.",
      file: `${FIXTURES}/readings.dont.tsx`,
      rule: "BL-405",
      says: "Use the kit's status controls. Direct Kumo Badge imports are forbidden.",
    },
  },
  {
    id: "charts",
    title: "Charts",
    summary:
      "One form per question: single measures in blue, categories in a fixed order, states in health colours.",
    route: "/patterns/charts",
    routeFile: `${ROUTES}/patterns.charts.tsx`,
    sources: [`${ROUTES}/patterns.charts.tsx`, `${PAGES}/patterns-charts-page.tsx`],
    do: {
      caption: "A series takes its colour from the data palette, in its fixed slot.",
      file: `${FIXTURES}/charts.do.tsx`,
    },
    dont: {
      caption: "A series with a colour typed in by hand.",
      file: `${FIXTURES}/charts.dont.tsx`,
      rule: "BL-402",
      says: "App code contains no hex, rgb() or hsl() colour literals; charts take palette from @secretcity/ui.",
    },
  },
  {
    id: "status",
    title: "Status",
    summary:
      "Line status: one row per thing, its state in a badge, its history in a strip, plus a timeline and a lifecycle.",
    route: "/patterns/status",
    routeFile: `${ROUTES}/patterns.status.tsx`,
    sources: [`${ROUTES}/patterns.status.tsx`, `${PAGES}/patterns-status-page.tsx`],
    do: {
      caption: "Health is a badge from the design system: green, yellow or red, with a word.",
      file: `${FIXTURES}/status.do.tsx`,
    },
    dont: {
      caption: "Kumo's Badge, with the colour chosen by hand.",
      file: `${FIXTURES}/status.dont.tsx`,
      rule: "BL-405",
      says: "Badges come from the @secretcity/ui wrappers, not from Kumo's Badge.",
    },
  },
  {
    id: "services",
    title: "Services",
    summary: "Tables: dense, sortable and calm, with colour only where a row needs a look.",
    route: "/patterns/services",
    routeFile: `${ROUTES}/patterns.services.index.tsx`,
    sources: [`${ROUTES}/patterns.services.index.tsx`, `${PAGES}/patterns-services-page.tsx`],
    do: {
      caption: "A kind in a table cell is a pill from the design system.",
      file: `${FIXTURES}/services.do.tsx`,
    },
    dont: {
      caption: "A square boxed label: the removed tag chip.",
      file: `${FIXTURES}/services.dont.tsx`,
      rule: "BL-405",
      says: "The square .tag-chip class is removed; a kind is drawn with KindBadge.",
    },
  },
  {
    id: "flows",
    title: "Flows and map",
    summary: "Where things are and how they move: a map for place, a pipeline for sequence.",
    route: "/patterns/flows",
    routeFile: `${ROUTES}/patterns.flows.tsx`,
    sources: [`${ROUTES}/patterns.flows.tsx`, `${PAGES}/patterns-flows-page.tsx`],
    do: {
      caption: "Icons are Phosphor, at the regular weight, beside a text label.",
      file: `${FIXTURES}/flows.do.tsx`,
    },
    dont: {
      caption: "An icon from another set.",
      file: `${FIXTURES}/flows.dont.tsx`,
      rule: "BL-404",
      says: "Icons come from @phosphor-icons/react only.",
    },
  },
  {
    id: "service-detail",
    title: "Service detail",
    summary:
      "One thing in depth: its state, figures, latency against target, the rollout, 90 days and its history.",
    route: "/patterns/services/service-a",
    routeFile: `${ROUTES}/patterns.services.service-a.tsx`,
    sources: [
      `${ROUTES}/patterns.services.service-a.tsx`,
      `${PAGES}/patterns-service-detail-page.tsx`,
    ],
    do: {
      caption: "Components come from the @secretcity/ui package, by name.",
      file: `${FIXTURES}/service-detail.do.tsx`,
    },
    dont: {
      caption: "The same component, reached by a path into the package's folders.",
      file: `${FIXTURES}/service-detail.dont.tsx`,
      rule: "BL-401",
      says: "UI imports tokens, the Kumo theme and the shell only from @secretcity/ui, never by a relative path into packages/ui.",
    },
  },
  {
    id: "shell",
    title: "Shell",
    summary: "The app shell, avatars and profile components that wrap every page.",
    route: "/shell",
    routeFile: `${ROUTES}/shell.tsx`,
    sources: [`${ROUTES}/shell.tsx`, `${PAGES}/shell-page.tsx`],
    installAt: "apps/web/index.html",
    do: {
      caption: "The root element names the secretcity theme.",
      file: `${FIXTURES}/shell.do.html`,
    },
    dont: {
      caption: "A root element with no theme.",
      file: `${FIXTURES}/shell.dont.html`,
      rule: "BL-403",
      says: 'The root element sets data-theme="secretcity" and data-mode.',
    },
  },
  {
    id: "components",
    title: "Components",
    summary: "Every badge kind, the standard forms, a form with validation and the asset table.",
    route: "/components",
    routeFile: `${ROUTES}/components.tsx`,
    sources: [`${ROUTES}/components.tsx`, `${PAGES}/components-page.tsx`],
    do: {
      caption: "Pick the component's own variant; the theme in @secretcity/ui does the styling.",
      file: `${FIXTURES}/components.do.tsx`,
    },
    dont: {
      caption: "Restyling Kumo through its internal class name.",
      file: `${FIXTURES}/components.dont.css`,
      rule: "BL-405",
      says: "No .kumo-* selectors outside @secretcity/ui: Kumo is themed, not restyled.",
    },
  },
];
