import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";

const theme = readFileSync(
  new URL("../../packages/ui/src/secretcity-theme.css", import.meta.url),
  "utf8",
);
const kumoDoc = readFileSync(new URL("../../docs/kumo.md", import.meta.url), "utf8");

test("docs/kumo.md maps every Kumo variable that secretcity-theme.css sets", () => {
  const themeBlock = theme.slice(
    theme.indexOf('[data-theme="secretcity"] {'),
    theme.indexOf("/* The app tile"),
  );
  const variables = [...themeBlock.matchAll(/^\s*(--[\w-]+):/gm)].map((match) => match[1]);
  expect(variables.length).toBeGreaterThan(80);
  const missing = variables.filter((variable) => !kumoDoc.includes(`\`${variable}\``));
  expect(missing).toEqual([]);
});
