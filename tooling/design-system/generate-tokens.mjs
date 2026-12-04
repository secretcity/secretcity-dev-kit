// Generates the design-system stylesheets from the selected theme's tokens.json,
// packages/ui/themes/<service.yaml brand.theme>/tokens.json (theme.mjs explains the theme folder).
//   node tooling/design-system/generate-tokens.mjs           write every output
//   node tooling/design-system/generate-tokens.mjs --check   fail if any is stale
//
// Outputs:
//   packages/ui/src/tokens.css           @font-face rules, colour variables per mode, scale, type styles
//   packages/ui/src/tailwind-theme.css   Tailwind v4 theme: clears off-brand utilities, maps the tokens
//   packages/ui/src/color-tokens.ts      colour values per mode, for canvas charts
//   packages/ui/src/theme-extension.css  the theme's own theme.css, or an empty stylesheet
//   docs/design-system.md                the token tables between the tokens:begin and tokens:end markers
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEFAULT_THEME, readTheme, readThemeId, relative, root } from "./theme.mjs";

/** The kit's own theme's token source. Tests read it so they hold in a copy with another theme. */
export const sourcePath = readTheme(DEFAULT_THEME).tokensPath;
export const themeExtensionPath = fileURLToPath(
  new URL("packages/ui/src/theme-extension.css", root),
);
export const tokensCssPath = fileURLToPath(new URL("packages/ui/src/tokens.css", root));
export const tailwindThemePath = fileURLToPath(new URL("packages/ui/src/tailwind-theme.css", root));
export const designSystemDocPath = fileURLToPath(new URL("docs/design-system.md", root));
export const colourModulePath = fileURLToPath(new URL("packages/ui/src/color-tokens.ts", root));

const HEADER = `/* Generated from the theme's tokens.json (packages/ui/themes/<brand.theme>/) by
 * tooling/design-system/generate-tokens.mjs. Edit the JSON and run \`vp run tokens:generate\`. */`;

const FAMILY_VARIABLES = { sans: "--font-sans", ui: "--font-ui", mono: "--font-mono" };
const STYLE_PROPERTIES = [
  ["fontSize", "font-size"],
  ["lineHeight", "line-height"],
  ["fontWeight", "font-weight"],
  ["letterSpacing", "letter-spacing"],
  ["textTransform", "text-transform"],
];

// Tailwind utility names for brand tokens whose CSS names would collide with Tailwind's red palette.
const UTILITY_ALIASES = { red: "brand", "red-hover": "brand-hover", "on-red": "on-brand" };

// Default Tailwind palettes Kumo does not use. Neutral, red and blue stay because Kumo's own
// semantic tokens are built from them; the secretcity theme re-points those at brand values.
const CLEARED_PALETTES = [
  "slate",
  "gray",
  "zinc",
  "stone",
  "orange",
  "amber",
  "yellow",
  "lime",
  "green",
  "emerald",
  "teal",
  "cyan",
  "sky",
  "indigo",
  "violet",
  "purple",
  "fuchsia",
  "pink",
  "rose",
];

const block = (selector, declarations, indent = "") =>
  `${indent}${selector} {\n${declarations.map((line) => `${indent}  ${line}`).join("\n")}\n${indent}}`;

/** Renders packages/ui/src/tokens.css. Light is the default; dark follows the system unless an
 * element pins a mode with `data-mode`, the attribute Kumo already uses. */
export function renderTokensCss(tokens) {
  const colours = tokens.color.tokens;
  const valueFor = (token, mode) =>
    typeof token.value === "object" ? token.value[mode] : token.value;
  const light = [
    "color-scheme: light;",
    ...colours.map((t) => `--${t.name}: ${valueFor(t, "light")};`),
  ];
  const dark = [
    "color-scheme: dark;",
    ...colours
      .filter((t) => typeof t.value === "object")
      .map((t) => `--${t.name}: ${t.value.dark};`),
  ];
  const fontFaces = tokens.type.fonts.map((font) =>
    block("@font-face", [
      `font-family: "${font.family}";`,
      `src: url("../${font.file}") format("woff2");`,
      `font-weight: ${font.weight};`,
      `font-style: ${font.style};`,
      "font-display: swap;",
    ]),
  );
  const scale = [
    ...tokens.spacing.tokens,
    ...tokens.radius.tokens,
    ...tokens.stroke.tokens,
    ...tokens.layout.tokens,
  ].map((token) => `--${token.name}: ${token.value};`);
  const families = Object.entries(tokens.type.families).map(
    ([name, stack]) => `${FAMILY_VARIABLES[name]}: ${stack};`,
  );
  const typeStyles = tokens.type.groups.flatMap((group) =>
    group.styles.map((style) =>
      block(
        `.${style.name}`,
        [
          `font-family: var(${FAMILY_VARIABLES[group.family]});`,
          ...STYLE_PROPERTIES.filter(([key]) => style[key] !== undefined).map(
            ([key, property]) => `${property}: ${style[key]};`,
          ),
          ...(style.name === "label" ? ["text-transform: uppercase;"] : []),
        ],
        "  ",
      ),
    ),
  );

  return `${HEADER}

${fontFaces.join("\n\n")}

${block(':root,\n[data-mode="light"]', light)}

@media (prefers-color-scheme: dark) {
${block(":root:not([data-mode])", dark, "  ")}
}

${block('[data-mode="dark"]', dark)}

${block(":root", [...scale, ...families])}

/* Type styles from the design system. Utilities can still override them. */
@layer components {
${typeStyles.join("\n\n")}
}
`;
}

/** Renders packages/ui/src/tailwind-theme.css for Tailwind v4. */
export function renderTailwindTheme(tokens) {
  const colourMappings = tokens.color.tokens.map(
    (token) => `--color-${UTILITY_ALIASES[token.name] ?? token.name}: var(--${token.name});`,
  );
  const textMappings = tokens.type.groups.flatMap((group) =>
    group.styles
      .filter((style) => style.name !== "wordmark")
      .flatMap((style) => [
        `--text-${style.name}: ${style.fontSize};`,
        `--text-${style.name}--line-height: ${style.lineHeight};`,
        ...(style.fontWeight === undefined
          ? []
          : [`--text-${style.name}--font-weight: ${style.fontWeight};`]),
        ...(style.letterSpacing === undefined
          ? []
          : [`--text-${style.name}--letter-spacing: ${style.letterSpacing};`]),
      ]),
  );
  const layout = Object.fromEntries(tokens.layout.tokens.map((token) => [token.name, token.value]));

  return `${HEADER}

/* Off-brand palettes and every shadow are cleared so no off-brand utility is reachable. */
${block("@theme", [
  ...CLEARED_PALETTES.map((palette) => `--color-${palette}-*: initial;`),
  "--shadow-*: initial;",
  "--inset-shadow-*: initial;",
  "--drop-shadow-*: initial;",
  "--text-shadow-*: initial;",
])}

/* Token utilities: bg-surface, text-ink-muted, border-line-strong, bg-brand, fill-data-3, text-h2. */
${block("@theme inline", [
  ...colourMappings,
  `--container-measure: ${layout.measure};`,
  `--container-page: ${layout["page-max"]};`,
  ...textMappings,
])}
`;
}

/** Renders packages/ui/src/color-tokens.ts: every colour token per mode, for code that cannot read
 * CSS variables, such as canvas charts. */
export function renderColourModule(tokens) {
  const entries = tokens.color.tokens.map((token) => {
    const light = typeof token.value === "object" ? token.value.light : token.value;
    const dark = typeof token.value === "object" ? token.value.dark : token.value;
    return `  ${JSON.stringify(token.name)}: { light: ${JSON.stringify(light)}, dark: ${JSON.stringify(dark)} },`;
  });
  return `// Generated from the theme's tokens.json (packages/ui/themes/<brand.theme>/) by
// tooling/design-system/generate-tokens.mjs. Edit the JSON and run \`vp run tokens:generate\`.

/** Every design-system colour token, resolved per mode. */
export const COLOR_TOKENS = {
${entries.join("\n")}
} as const;

/** A design-system colour token name, such as \`ink\` or \`data-3\`. */
export type ColorTokenName = keyof typeof COLOR_TOKENS;
`;
}

const DOC_BEGIN =
  "<!-- tokens:begin (generated by tooling/design-system/generate-tokens.mjs; do not edit) -->";
const DOC_END = "<!-- tokens:end -->";

// What each interface colour is for. A token without an entry here fails the generator test, so a
// new token cannot reach the doc without a stated use. A theme states its own with a token's
// `usage` in its tokens.json: that replaces the entry here, and gives a colour the theme adds its
// row in the doc.
export const COLOUR_USE = {
  bg: "The page ground, behind every card",
  surface: "Where content is: cards, panels, tables, code blocks",
  "surface-raised":
    "Insets on a card: table header rows, inputs, the dock's frame, hover and selected rows, inline code",
  chrome: "The header, footer and rail rows of the frame",
  line: "Hairline dividers and card edges; decorative only",
  "line-strong": "The edge of every control: inputs, checkboxes, secondary buttons",
  ink: "Text, headings, icons",
  "ink-muted": "Secondary text, dates, captions, units, inactive navigation",
  inverse:
    "The primary button (black in light, white in dark), the hub mark on a map, and the ground of the one inverted band per page. Never a badge: grey and ink are not emphasis",
  "on-inverse": "Text and icons on `inverse`",
  red: 'The theme red as a fill: the tile\'s full stop, the active navigation marker, "needs you", text selection. Never on data, never a button',
  "red-hover": "The theme red on hover, where a red element is interactive",
  "on-red": "Text on a red fill, and on a `data-critical` fill",
  "red-text":
    "Red as text under 24px: links and the focus ring. Validation errors take `data-critical-text`",
  "red-wash": "The ground of a critical callout",
  info: "Information, solid: the badge of the one version, stage or count that is current or in use",
  "on-info": "Text on an `info` fill",
  "info-wash":
    "Information, tinted: a version, a stage, a count, a kind, a lifecycle. `data-1` at 14 percent on `surface` (24 in dark)",
  "info-text": "Text on `info-wash`",
  change:
    "Change, solid: the badge of what is new; the underline of added text and the bar beside a changed block",
  "on-change": "Text on a `change` fill",
  "change-wash":
    "Change, tinted: edited, on trial, not yet kept; the ground of added text. `change` at 14 percent on `surface` (24 in dark)",
  "change-text": "Text on `change-wash`",
};

const INTERFACE_COLOURS = Object.keys(COLOUR_USE);

// The kit's own data tokens, which the data tables list by pattern or by name.
const KIT_DATA_PATTERN =
  /^data-(?:\d+|div-.+|seq-.+|good|warning|serious|critical|good-text|critical-text|good-wash|warning-wash|critical-wash|good-soft|good-faint|on-fill|other)$/;

/** The first font of a CSS font-family list, unquoted: the name the type table shows. */
const firstFamily = (list) =>
  typeof list === "string" ? list.split(",")[0].trim().replaceAll('"', "") : undefined;

const valueIn = (token, mode) =>
  typeof token.value === "object" ? token.value[mode] : token.value;
const utilityName = (name) => UTILITY_ALIASES[name] ?? name;
const row = (cells) => `| ${cells.join(" | ")} |`;
const table = (header, rows) =>
  [row(header), row(header.map(() => "---")), ...rows.map(row)].join("\n");

/** Renders the token tables of docs/design-system.md, one section per token group. */
export function renderDocTables(tokens) {
  const byName = new Map(tokens.color.tokens.map((token) => [token.name, token]));
  const colour = (name) => {
    const token = byName.get(name);
    if (!token)
      throw new Error(`Design-system doc names a colour token that does not exist: ${name}`);
    return token;
  };
  const swatches = (names) =>
    names.map((name) => {
      const token = colour(name);
      return [`\`${name}\``, `\`${valueIn(token, "light")}\``, `\`${valueIn(token, "dark")}\``];
    });
  const dataNames = tokens.color.tokens.map((token) => token.name);
  // Colours the theme adds beyond the kit's set, with the use it states for each.
  const added = tokens.color.tokens.filter(
    (token) =>
      typeof token.usage === "string" &&
      !Object.hasOwn(COLOUR_USE, token.name) &&
      !KIT_DATA_PATTERN.test(token.name),
  );
  const interfaceNames = [
    ...INTERFACE_COLOURS,
    ...added.filter((token) => !token.name.startsWith("data-")).map((token) => token.name),
  ];
  const useOf = (name) => byName.get(name)?.usage ?? COLOUR_USE[name];
  const categorical = dataNames.filter((name) => /^data-\d+$/.test(name));
  const status = [
    "data-good",
    "data-warning",
    "data-serious",
    "data-critical",
    "data-good-text",
    "data-critical-text",
    "data-good-wash",
    "data-warning-wash",
    "data-critical-wash",
    "data-good-soft",
    "data-good-faint",
    "data-on-fill",
    "data-other",
    ...added.filter((token) => token.name.startsWith("data-")).map((token) => token.name),
  ];
  const diverging = dataNames.filter((name) => name.startsWith("data-div-"));
  const hues = [
    ...new Set(
      dataNames
        .filter((name) => name.startsWith("data-seq-"))
        .map((name) => name.replace(/^data-seq-/, "").replace(/-\d+$/, "")),
    ),
  ];
  const steps = [100, 200, 300, 400, 500, 600, 700, 800, 900];
  const sequential = hues.flatMap((hue) =>
    ["light", "dark"].map((mode) => [
      `\`data-seq-${hue}-*\``,
      mode,
      ...steps.map((step) => `\`${valueIn(colour(`data-seq-${hue}-${step}`), mode)}\``),
    ]),
  );
  const groups = tokens.type.groups.flatMap((group) =>
    group.styles.map((style) => [
      `\`${style.name}\``,
      firstFamily(tokens.type.families?.[group.family]) ??
        (group.family === "sans" ? "Inter" : group.family === "ui" ? "Geist" : "JetBrains Mono"),
      `${style.fontSize} / ${style.lineHeight}`,
      String(style.fontWeight),
      style.letterSpacing ?? "normal",
      style.textTransform ?? "none",
      style.name === "wordmark" ? "none" : `\`.${style.name}\`, \`text-${style.name}\``,
    ]),
  );
  const scale = (list, utility) =>
    list.map((token) => [`\`${token.name}\``, `\`${token.value}\``, utility(token)]);

  return [
    "#### Interface colour",
    table(
      ["Token", "Tailwind", "Light", "Dark", "Use"],
      interfaceNames.map((name) => [
        `\`${name}\``,
        `\`${utilityName(name)}\``,
        `\`${valueIn(colour(name), "light")}\``,
        `\`${valueIn(colour(name), "dark")}\``,
        useOf(name),
      ]),
    ),
    "#### Categorical data colour",
    "Tailwind utilities are the token name: `fill-data-3`, `text-data-good-text`.",
    table(["Token", "Light", "Dark"], swatches(categorical)),
    "#### Status and other data colour",
    table(
      ["Token", "Light", "Dark", "Use"],
      status.map((name) => {
        const token = colour(name);
        return [
          `\`${name}\``,
          `\`${valueIn(token, "light")}\``,
          `\`${valueIn(token, "dark")}\``,
          token.usage ?? "",
        ];
      }),
    ),
    "#### Diverging data colour",
    table(["Token", "Light", "Dark"], swatches(diverging)),
    "#### Sequential data colour",
    table(["Ramp", "Mode", ...steps.map(String)], sequential),
    "#### Type scale",
    table(
      ["Style", "Font", "Size / line", "Weight", "Tracking", "Case", "Class, Tailwind"],
      groups,
    ),
    "#### Fonts",
    table(
      ["Family", "Stack"],
      Object.entries(tokens.type.families).map(([name, stack]) => [
        `\`${FAMILY_VARIABLES[name]}\``,
        stack.replaceAll("|", "\\|"),
      ]),
    ),
    "#### Spacing",
    table(
      ["Token", "Value", "Tailwind"],
      scale(
        tokens.spacing.tokens,
        (t) => `\`p-${Number(t.value.replace("px", "")) / 4}\` and the other spacing utilities`,
      ),
    ),
    "#### Radius",
    table(
      ["Token", "Value", "Use"],
      tokens.radius.tokens.map((t) => [
        `\`${t.name}\``,
        `\`${t.value}\``,
        {
          "radius-0": "Cards, panels, tiles, avatars",
          "radius-sm": "Inline code, switches",
          "radius-md": "Buttons and inputs. A badge is a pill and takes no radius token",
        }[t.name] ?? "",
      ]),
    ),
    "#### Stroke",
    table(
      ["Token", "Value", "Use"],
      tokens.stroke.tokens.map((t) => [
        `\`${t.name}\``,
        `\`${t.value}\``,
        {
          "stroke-hair": "Dividers, card and control edges",
          "stroke-bold": "The focus ring, the current-page underline",
        }[t.name] ?? "",
      ]),
    ),
    "#### Layout",
    table(
      ["Token", "Value", "Tailwind"],
      tokens.layout.tokens.map((t) => [
        `\`${t.name}\``,
        `\`${t.value}\``,
        `\`max-w-${t.name === "page-max" ? "page" : t.name}\``,
      ]),
    ),
  ].join("\n\n");
}

/** Replaces the generated token block of the design-system doc with fresh tables. */
export function renderDesignSystemDoc(tokens, current) {
  const start = current.indexOf(DOC_BEGIN);
  const end = current.indexOf(DOC_END);
  if (start === -1 || end === -1 || end < start) {
    throw new Error(`docs/design-system.md is missing the ${DOC_BEGIN} and ${DOC_END} markers.`);
  }
  return `${current.slice(0, start)}${DOC_BEGIN}\n\n${renderDocTables(tokens)}\n\n${current.slice(end)}`;
}

/** The theme's own stylesheet, imported after the kit's Kumo mapping. Empty when it has none. */
export function renderThemeExtension(theme) {
  const header = `/* Generated from ${relative(new URL("theme.css", theme.dir))} by
 * tooling/design-system/generate-tokens.mjs for the theme "${theme.id}". Edit the theme's theme.css
 * and run \`vp run tokens:generate\`. */`;
  const body = theme.css.trim();
  return body === ""
    ? `${header}\n\n/* The theme "${theme.id}" adds no rules of its own. */\n`
    : `${header}\n\n${body}\n`;
}

/** Every output for one theme, as [absolute path, contents]. */
export function renderOutputs(theme, currentDoc = readFileSync(designSystemDocPath, "utf8")) {
  return [
    [tokensCssPath, renderTokensCss(theme.tokens)],
    [tailwindThemePath, renderTailwindTheme(theme.tokens)],
    [colourModulePath, renderColourModule(theme.tokens)],
    [themeExtensionPath, renderThemeExtension(theme)],
    [designSystemDocPath, renderDesignSystemDoc(theme.tokens, currentDoc)],
  ];
}

function run() {
  const theme = readTheme(readThemeId());
  const outputs = renderOutputs(theme);
  if (process.argv.includes("--check")) {
    const stale = outputs.filter(([path, css]) => {
      try {
        return readFileSync(path, "utf8") !== css;
      } catch {
        return true;
      }
    });
    if (stale.length > 0) {
      console.error(
        `Stale design-system output for the theme "${theme.id}": ${stale.map(([path]) => path.slice(fileURLToPath(root).length)).join(", ")}. Run \`vp run tokens:generate\` and commit the result.`,
      );
      process.exit(1);
    }
    console.log(`Design-system outputs match the theme "${theme.id}" (${relative(theme.dir)}).`);
    return;
  }
  for (const [path, css] of outputs) writeFileSync(path, css);
  console.log(
    `Wrote tokens.css, tailwind-theme.css, color-tokens.ts and theme-extension.css in packages/ui/src, and the token tables in docs/design-system.md, from the theme "${theme.id}".`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run();
