import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";
import {
  COLOUR_USE,
  designSystemDocPath,
  renderColourModule,
  renderDesignSystemDoc,
  renderDocTables,
  renderTailwindTheme,
  renderTokensCss,
  sourcePath,
} from "./generate-tokens.mjs";
import { readTheme, readThemeId, themeIds } from "./theme.mjs";

const tokens = JSON.parse(readFileSync(sourcePath, "utf8"));

test("light is the default and dark follows data-mode or the system", () => {
  const css = renderTokensCss(tokens);
  expect(css).toContain(':root,\n[data-mode="light"] {\n  color-scheme: light;\n  --bg: #ececea;');
  expect(css).toContain(":root:not([data-mode]) {\n    color-scheme: dark;\n    --bg: #000000;");
  expect(css).toContain('[data-mode="dark"] {\n  color-scheme: dark;\n  --bg: #000000;');
});

test("the brand red keeps one value in both modes, so it is not redeclared for dark", () => {
  const css = renderTokensCss(tokens);
  const darkBlock = css.slice(css.indexOf('[data-mode="dark"] {'));
  expect(darkBlock).not.toContain("--red: ");
  expect(darkBlock).toContain("--red-text: #ff3b21;");
});

test("Tailwind reaches the brand red as `brand`, so Kumo's red palette stays intact", () => {
  const theme = renderTailwindTheme(tokens);
  expect(theme).toContain("--color-brand: var(--red);");
  expect(theme).not.toContain("--color-red: var(--red);");
  expect(theme).toContain("--color-data-1: var(--data-1);");
  expect(theme).toContain("--color-gray-*: initial;");
  expect(theme).not.toContain("--color-neutral-*: initial;");
});

test("the colour module carries every token for canvas charts", () => {
  const module = renderColourModule(tokens);
  for (const token of tokens.color.tokens) expect(module).toContain(`"${token.name}":`);
});

test("every interface colour has a stated use, and no use names a missing token", () => {
  const interfaceNames = tokens.color.tokens
    .map((token) => token.name)
    .filter((name) => !name.startsWith("data-"));
  expect(Object.keys(COLOUR_USE).sort()).toEqual(interfaceNames.sort());
});

test("every theme states a use for each colour it adds, so each reaches the doc", () => {
  for (const id of themeIds()) {
    const theme = readTheme(id);
    for (const token of theme.tokens.color.tokens) {
      if (Object.hasOwn(COLOUR_USE, token.name) || token.name.startsWith("data-")) continue;
      expect(typeof token.usage, `${id}: ${token.name} needs a usage`).toBe("string");
    }
  }
});

test("a theme's own usage replaces the kit's wording and gives an added colour its row", () => {
  const themed = structuredClone(tokens);
  themed.color.tokens.find((token) => token.name === "red").usage = "Needs you, in magenta";
  themed.color.tokens.push(
    { name: "joint-1", value: "#ffcc00", usage: "The spectrum's first stop" },
    { name: "data-yellow", value: "#ffcc00", usage: "A single-colour yellow mark" },
  );
  const tables = renderDocTables(themed);
  expect(tables).toContain("| Needs you, in magenta |");
  expect(tables).toContain(
    "| `joint-1` | `joint-1` | `#ffcc00` | `#ffcc00` | The spectrum's first stop |",
  );
  expect(tables).toContain(
    "| `data-yellow` | `#ffcc00` | `#ffcc00` | A single-colour yellow mark |",
  );
});

test("the design-system doc carries the generated tables and rejects a missing marker", () => {
  const doc = readFileSync(designSystemDocPath, "utf8");
  // The doc holds the tables of the theme service.yaml selects, which in a copy may not be the kit's.
  expect(renderDesignSystemDoc(readTheme(readThemeId()).tokens, doc)).toBe(doc);
  expect(renderDesignSystemDoc(tokens, doc)).toContain(
    "| `red-text` | `red-text` | `#c40000` | `#ff3b21` |",
  );
  expect(() => renderDesignSystemDoc(tokens, "no markers")).toThrow("missing the");
});

test("the doc type table lists every style once", () => {
  const tables = renderDocTables(tokens);
  for (const group of tokens.type.groups)
    for (const style of group.styles) expect(tables).toContain(`| \`${style.name}\` |`);
});
