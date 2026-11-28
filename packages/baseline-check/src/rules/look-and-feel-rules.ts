import type { BaselineProject, ProjectFile, StaticRule } from "../baseline-check-types.ts";
import { lineOfOffset } from "../jsonc-text.ts";
import { frameRuleSeverity } from "./frame-setting.ts";
import { blankComments, finding, isDesignSystemPath } from "./rule-helpers.ts";

const FOREIGN_ICON_PACKAGES = [
  "lucide-react",
  "react-icons",
  "@heroicons/react",
  "@tabler/icons-react",
  "@radix-ui/react-icons",
  "@mui/icons-material",
  "@fortawesome/react-fontawesome",
  "react-feather",
  "phosphor-react",
];

const COLOUR_LITERAL =
  /(?<![\w&-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:rgba?|hsla?)\(/g;

function ownFiles(project: BaselineProject): readonly ProjectFile[] {
  return project.uiFiles.filter((file) => !isDesignSystemPath(file.path));
}

function isGenerated(file: ProjectFile): boolean {
  return /generated/i.test(file.text.split("\n", 3).join("\n"));
}

function isExtensionStylesheet(file: ProjectFile): boolean {
  return /extension.*\.css$/.test(file.path);
}

/** The text of the string literals in TypeScript or TSX source, other text blanked. */
function stringLiteralText(text: string): string {
  return text.replace(/(["'`])(?:\\.|(?!\1)[^\\\n])*\1|[\s\S]/g, (piece) =>
    piece.length > 1 ? piece : piece === "\n" ? "\n" : " ",
  );
}

/** BL-401: tokens, Kumo theme and shell come only from @secretcity/ui. */
const uiFromDesignSystem: StaticRule = {
  id: "BL-401",
  title: "UI imports tokens, the Kumo theme and the shell only from @secretcity/ui",
  check(project) {
    if (project.kind !== "web") return [];
    const found = [];
    const sheets = ownFiles(project).filter((file) => file.path.endsWith(".css"));
    const importsTokens = sheets.some((file) =>
      /@import\s+["']@secretcity\/ui\/tokens\.css["']/.test(file.text),
    );
    const importsTheme = sheets.some((file) =>
      /@import\s+["']@secretcity\/ui\/secretcity-theme\.css["']/.test(file.text),
    );
    const where = sheets[0]?.path ?? project.relativePath(`${project.appDir}/src`);
    if (!importsTokens)
      found.push(
        finding(
          "BL-401",
          "error",
          where,
          "The app stylesheet does not import @secretcity/ui/tokens.css.",
          'Add `@import "@secretcity/ui/tokens.css";` to the app stylesheet.',
        ),
      );
    if (!importsTheme)
      found.push(
        finding(
          "BL-401",
          "error",
          where,
          "The app stylesheet does not import the Kumo theme from @secretcity/ui.",
          'Add `@import "@secretcity/ui/secretcity-theme.css";` after the tokens.',
        ),
      );
    for (const file of ownFiles(project)) {
      for (const match of blankComments(file.text).matchAll(/@theme\b/g)) {
        found.push(
          finding(
            "BL-401",
            "error",
            file.path,
            "Defines a Tailwind @theme in the app; tokens belong to @secretcity/ui.",
            "Delete the @theme block; add product tokens in an extension file that only references baseline tokens (BL-406).",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
      for (const match of file.text.matchAll(
        /from\s+["'](?:\.\.?\/)+[^"']*packages\/ui[^"']*["']|@import\s+["'](?:\.\.?\/)+[^"']*packages\/ui[^"']*["']/g,
      )) {
        found.push(
          finding(
            "BL-401",
            "error",
            file.path,
            "Reaches into packages/ui by relative path.",
            "Import from the @secretcity/ui package.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }
    return found;
  },
};

/** BL-402: no colour literals outside @secretcity/ui. */
const noColourLiterals: StaticRule = {
  id: "BL-402",
  title: "App code contains no hex, rgb() or hsl() colour literals outside @secretcity/ui",
  check(project) {
    const found = [];
    for (const file of ownFiles(project)) {
      if (isGenerated(file) || file.path.endsWith(".html")) continue;
      const scanned = file.path.endsWith(".css")
        ? blankComments(file.text)
        : stringLiteralText(blankComments(file.text));
      for (const match of scanned.matchAll(COLOUR_LITERAL)) {
        found.push(
          finding(
            "BL-402",
            "error",
            file.path,
            `Colour literal ${match[0]} in app code.`,
            "Use a design-system token (`bg-surface`, `text-ink-muted`, `var(--...)`); charts take `palette` from @secretcity/ui.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }
    return found;
  },
};

/** BL-403: root sets data-theme and data-mode; the app uses AppFrame. */
const rootThemeAndShell: StaticRule = {
  id: "BL-403",
  title: 'The root element sets data-theme="secretcity" and data-mode; the app uses AppFrame',
  check(project) {
    if (project.kind !== "web") return [];
    const found = [];
    const html = ownFiles(project).find((file) => file.path.endsWith("index.html")) ?? {
      path: project.relativePath(`${project.appDir}/index.html`),
      text: project.readFile(project.relativePath(`${project.appDir}/index.html`)) ?? "",
    };
    if (!/<html[^>]*\bdata-theme=["']secretcity["']/.test(html.text)) {
      found.push(
        finding(
          "BL-403",
          "error",
          html.path,
          '<html> does not set data-theme="secretcity".',
          'Add `data-theme="secretcity"` to the <html> element in index.html.',
        ),
      );
    }
    const setsMode = ownFiles(project).some(
      (file) =>
        /dataset\.mode\b|setAttribute\(\s*["']data-mode["']/.test(file.text) ||
        /<html[^>]*\bdata-mode=/.test(file.text),
    );
    if (!setsMode) {
      found.push(
        finding(
          "BL-403",
          "error",
          project.relativePath(`${project.appDir}/src`),
          "Nothing sets data-mode on the root element.",
          "Set `document.documentElement.dataset.mode` to light or dark from the user's colour-mode preference.",
        ),
      );
    }
    const importsFrame = ownFiles(project).some((file) =>
      /import\s*\{[^}]*\bAppFrame\b[^}]*\}\s*from\s*["']@secretcity\/ui["']/.test(file.text),
    );
    if (!importsFrame) {
      const uiPackage = project.locatePackage("@secretcity/ui");
      const uiIndex = uiPackage
        ? project.readFile(project.relativePath(`${uiPackage}/src/index.ts`))
        : undefined;
      const uiShipsFrame = uiIndex !== undefined && /\bAppFrame\b/.test(uiIndex);
      found.push(
        finding(
          "BL-403",
          uiShipsFrame ? "error" : "warn",
          project.relativePath(`${project.appDir}/src`),
          uiShipsFrame
            ? "The app does not import AppFrame from @secretcity/ui."
            : "The app uses its own frame; @secretcity/ui does not export AppFrame yet.",
          'Import `AppFrame` from "@secretcity/ui", pass it `settings`, and delete the local frame. AppShell is replaced by AppFrame: three columns and three rows, with the dock built in.',
        ),
      );
    }
    return found;
  },
};

/** BL-404: icons come from @phosphor-icons/react only. */
const phosphorIconsOnly: StaticRule = {
  id: "BL-404",
  title: "Icons come from @phosphor-icons/react only",
  check(project) {
    const found = [];
    for (const file of ownFiles(project)) {
      for (const match of file.text.matchAll(/from\s+["']([^"']+)["']/g)) {
        const specifier = match[1] ?? "";
        if (
          FOREIGN_ICON_PACKAGES.some(
            (name) => specifier === name || specifier.startsWith(`${name}/`),
          )
        ) {
          found.push(
            finding(
              "BL-404",
              "error",
              file.path,
              `Icons imported from ${specifier}.`,
              "Use the Phosphor icon at the `regular` weight from @phosphor-icons/react.",
              lineOfOffset(file.text, match.index),
            ),
          );
        }
      }
    }
    return found;
  },
};

/** Kumo colour utilities (`bg-kumo-base`, `text-kumo-subtle`, `border-kumo-line`) bypass the design tokens. */
const KUMO_COLOUR_UTILITY =
  /(?<![\w-])(?:[\w-]+:)*(?:bg|text|border|ring|outline|fill|stroke|divide)-kumo-[\w/-]+/g;

/** Corner utilities beyond the 2px and 4px scale: `rounded-lg`, `rounded-full` and the like. */
const ROUNDED_BEYOND_SCALE =
  /(?<![\w-])(?:[\w-]+:)*rounded(?:-[tblrse]{1,2})?-(?:lg|xl|2xl|3xl|full)(?![\w-])/g;

/**
 * The badges of `@secretcity/ui`, and Kumo's `Badge` they are built on. Only these are badges: a
 * home-made `StatusBadge` is not, whatever its name ends in.
 */
const BADGE_COMPONENTS = new Set([
  "Badge",
  "AbsentBadge",
  "ChangeBadge",
  "CountBadge",
  "GoodScaleBadge",
  "HealthBadge",
  "InfoBadge",
  "KindBadge",
  "LifecycleBadge",
  "NeedsYouBadge",
  "SeverityBadge",
  "VersionBadge",
]);

/**
 * True when the class at `offset` is on a badge: it sits inside the opening tag of one of the
 * design system's badge components. The pill is a badge's shape, so a badge is exempt from the
 * rounded-shape warning. A class anywhere else, including on a box around a badge or on a
 * component an app named `SomethingBadge`, is not.
 */
function isOnBadge(text: string, offset: number): boolean {
  const tagStart = text.lastIndexOf("<", offset);
  if (tagStart === -1) return false;
  const opening = text.slice(tagStart, offset);
  if (opening.includes(">")) return false;
  const name = /^<([A-Za-z][\w.]*)/.exec(opening)?.[1];
  return name !== undefined && BADGE_COMPONENTS.has(name);
}

/** Kumo's `Badge` imported into app code, from the package root or its component path. */
const RAW_KUMO_BADGE_IMPORT =
  /import\s*(?:type\s*)?\{[^}]*\bBadge\b[^}]*\}\s*from\s*["']@cloudflare\/kumo(?:\/components\/badge)?["']/g;

/** The square chip the design system removed on 13 Nov 2026. */
const REMOVED_TAG_CHIP = /(?<![\w-])tag-chip(?![\w-])/g;

/** BL-405: Kumo is themed, not restyled. */
const kumoThemedNotRestyled: StaticRule = {
  id: "BL-405",
  title:
    "Kumo components are themed, not restyled: no !important and no .kumo-* selectors outside @secretcity/ui; badges come from the @secretcity/ui wrappers, not Kumo's Badge or the removed .tag-chip (warning: no kumo colour utilities, no rounded beyond the scale except on a badge)",
  check(project) {
    const found = [];
    for (const file of ownFiles(project)) {
      if (!/\.(css|tsx?)$/.test(file.path)) continue;
      const text = blankComments(file.text);
      for (const match of text.matchAll(/!important\b/g)) {
        found.push(
          finding(
            "BL-405",
            "error",
            file.path,
            "Uses !important.",
            "Move the override into the Kumo theme in @secretcity/ui, or fix the specificity.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
      const badgeSeverity = frameRuleSeverity(project);
      for (const match of text.matchAll(RAW_KUMO_BADGE_IMPORT)) {
        found.push(
          finding(
            "BL-405",
            badgeSeverity,
            file.path,
            "Imports Kumo's Badge directly: an app does not choose a badge's colour by hand.",
            "Use the typed wrapper for the use from @secretcity/ui: `HealthBadge`, `SeverityBadge`, `GoodScaleBadge`, `LifecycleBadge`, `VersionBadge`, `CountBadge`, `KindBadge`, `InfoBadge`, `ChangeBadge`, `AbsentBadge` or `NeedsYouBadge`.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
      const chipText = file.path.endsWith(".css") ? text : stringLiteralText(text);
      for (const match of chipText.matchAll(REMOVED_TAG_CHIP)) {
        found.push(
          finding(
            "BL-405",
            badgeSeverity,
            file.path,
            "Uses the removed .tag-chip class: a square boxed label is an anti-pattern and is no longer styled.",
            "Draw a kind or a tag with `KindBadge` from @secretcity/ui (or the wrapper for the use); an identifier is plain `code` text with no box.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
      if (/\.tsx?$/.test(file.path) && !isGenerated(file)) {
        const literals = stringLiteralText(text);
        for (const match of literals.matchAll(KUMO_COLOUR_UTILITY)) {
          found.push(
            finding(
              "BL-405",
              "warn",
              file.path,
              `Uses the Kumo colour utility ${match[0]}.`,
              "Use a design-system token (`bg-surface`, `text-ink-muted`, `border-line`) or a kit component. Kumo's own colours are mapped, not borrowed.",
              lineOfOffset(file.text, match.index),
            ),
          );
        }
        for (const match of literals.matchAll(ROUNDED_BEYOND_SCALE)) {
          if (isOnBadge(text, match.index)) continue;
          found.push(
            finding(
              "BL-405",
              "warn",
              file.path,
              `Uses ${match[0]}, a corner beyond the radius scale.`,
              "Cards are square (`rounded-none`), controls take `rounded-sm` or `rounded-md`. Only a badge is a pill: draw it with a badge wrapper from @secretcity/ui.",
              lineOfOffset(file.text, match.index),
            ),
          );
        }
      }
      if (file.path.endsWith(".css")) {
        for (const match of text.matchAll(/\.kumo-[\w-]+/g)) {
          found.push(
            finding(
              "BL-405",
              "error",
              file.path,
              `Selects Kumo's internal class ${match[0]}.`,
              "Theme through Kumo's tokens or `[data-kumo-component]` attributes in @secretcity/ui, not its class names.",
              lineOfOffset(file.text, match.index),
            ),
          );
        }
      }
    }
    return found;
  },
};

/** BL-406: product tokens live in an extension file that only references baseline tokens. */
const productTokenExtension: StaticRule = {
  id: "BL-406",
  title:
    "Product-specific visual tokens are an extension file that only references baseline tokens",
  check(project) {
    const found = [];
    for (const file of ownFiles(project).filter((candidate) => candidate.path.endsWith(".css"))) {
      const text = blankComments(file.text);
      if (isExtensionStylesheet(file)) {
        for (const match of text.matchAll(/(--[\w-]+)\s*:\s*([^;}\n]+)/g)) {
          if (!/var\(--/.test(match[2] ?? "")) {
            found.push(
              finding(
                "BL-406",
                "error",
                file.path,
                `Extension token ${match[1]} is not defined from a baseline token.`,
                "Define product tokens as `var(--baseline-token)` or a calc/color-mix of baseline tokens.",
                lineOfOffset(file.text, match.index),
              ),
            );
          }
        }
        continue;
      }
      for (const match of text.matchAll(
        /^\s*(--(?:color|ink|surface|line|red|chart)[\w-]*)\s*:/gm,
      )) {
        found.push(
          finding(
            "BL-406",
            "warn",
            file.path,
            `Defines the visual token ${match[1]} outside an extension file.`,
            "Move product tokens into a stylesheet named `*extension*.css` that references baseline tokens.",
            lineOfOffset(file.text, match.index),
          ),
        );
      }
    }
    return found;
  },
};

/** The look-and-feel rules, BL-401 to BL-406. */
export const lookAndFeelRules: readonly StaticRule[] = [
  uiFromDesignSystem,
  noColourLiterals,
  rootThemeAndShell,
  phosphorIconsOnly,
  kumoThemedNotRestyled,
  productTokenExtension,
];
