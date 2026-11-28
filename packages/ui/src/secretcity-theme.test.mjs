import { readFileSync } from "node:fs";
import { expect, test } from "vite-plus/test";

const theme = readFileSync(new URL("./secretcity-theme.css", import.meta.url), "utf8");

test("the Kumo mapping holds no colour values of its own; tokens.css is the only source", () => {
  expect(theme).not.toMatch(/#[0-9a-f]{3,8}\b/i);
});

test("navigation and icon tints use a neutral surface, not the red wash", () => {
  expect(theme).toContain("--color-kumo-tint: var(--surface-raised);");
});

test("Kumo navigation icons override Kumo's 40 percent opacity", () => {
  expect(theme).toContain('svg[class~="opacity-40"] {\n  opacity: 1 !important;');
});

test("Kumo's shadow edge and drop are transparent: the design system has no shadows", () => {
  expect(theme).toContain("--color-kumo-shadow-edge: transparent;");
  expect(theme).toContain("--color-kumo-shadow-drop: transparent;");
  expect(theme).not.toMatch(/--color-kumo-shadow-\w+:\s*color-mix/);
});

const overrides = readFileSync(new URL("./secretcity-overrides.css", import.meta.url), "utf8");

test("table rows are not zebra-striped: Kumo's even-row ground is neutralised", () => {
  // Kumo's default row variant is `even:bg-kumo-elevated`; the override must out-rank it.
  const rule = overrides.match(
    /\[data-theme="secretcity"\] table tr:nth-child\(even\):not\(\.bg-kumo-tint\) \{([^}]*)\}/,
  );
  expect(rule?.[1]).toContain("background-color: transparent;");
  expect(rule?.[1]).toContain("--kumo-table-row-bg: var(--color-kumo-base);");
});

test("selected table rows keep their tint", () => {
  expect(overrides).toContain(":not(.bg-kumo-tint)");
});

test("LayerCard surfaces are square: cards are radius-0, not Kumo's rounded-lg", () => {
  const rule = overrides.match(/\.overflow-hidden\.rounded-lg\.ring:is\([^)]*\) \{([^}]*)\}/);
  expect(rule?.[1]).toContain("border-radius: var(--radius-0);");
});

test("the override file holds no colour values of its own", () => {
  expect(overrides).not.toMatch(/#[0-9a-f]{3,8}\b/i);
});

test("Switch is ink and line-strong with a bg thumb: no Kumo blue, no red", () => {
  const on = overrides.match(/\[data-kumo-component="Switch"\]\[aria-checked="true"\] \{([^}]*)\}/);
  expect(on?.[1]).toContain("background-color: var(--inverse);");
  const off = overrides.match(/\[data-kumo-component="Switch"\] \{([^}]*)\}/);
  expect(off?.[1]).toContain("background-color: var(--line-strong);");
  const thumb = overrides.match(/\[data-kumo-component="Switch"\] > div \{([^}]*)\}/);
  expect(thumb?.[1]).toContain("background-color: var(--bg);");
  expect(overrides).not.toMatch(/\[data-kumo-component="Switch"\][^{]*\{[^}]*(blue|var\(--red)/);
});

test("native radios, checkboxes and ranges take the ink accent", () => {
  expect(overrides).toContain("accent-color: var(--ink);");
});

const components = readFileSync(new URL("./secretcity-components.css", import.meta.url), "utf8");

test("the theme no longer squares Kumo's badge, and sets it in the heading font", () => {
  expect(overrides).not.toContain(".inline-flex.rounded-full.text-xs.font-medium");
  const rule = overrides.match(/\[data-kumo-component="Badge"\] \{([^}]*)\}/);
  expect(rule?.[1]).toContain("font-family: var(--font-sans);");
  expect(rule?.[1]).toContain("font-weight: 600;");
  expect(rule?.[1]).not.toContain("border-radius");
});

test("the kit ships no square chip", () => {
  expect(components).not.toContain("tag-chip");
  expect(components).not.toMatch(/font-family: var\(--font-mono\)/);
});

test("a nav-style title asked for in ink is ink: the page title, the dock title, the app name", () => {
  expect(components).toMatch(/\.nav\.text-ink \{\s*color: var\(--ink\);/);
});

test("changed text is violet: added on the change tint with an underline, removed struck through", () => {
  const added = components.match(/\.text-added \{([^}]*)\}/)?.[1] ?? "";
  expect(added).toContain("background: var(--change-wash);");
  expect(added).toContain("underline var(--stroke-bold) var(--change)");
  const removed = components.match(/\.text-removed \{([^}]*)\}/)?.[1] ?? "";
  expect(removed).toContain("text-decoration: line-through;");
  expect(removed).toContain("color: var(--ink-muted);");
  expect(added + removed).not.toMatch(/data-good|data-critical|--red/);
  expect(components).toMatch(/\.changed-block \{[^}]*border-left: 3px solid var\(--change\);/);
});

test("a bare Kumo Badge is never grey or solid ink: each of Kumo's fills is routed to a tone", () => {
  const badgeRules = [
    ...overrides.matchAll(/\[data-kumo-component="Badge"\]([^{]*)\{([^}]*)\}/g),
  ].map(([, selector, body]) => ({ selector, body }));
  const ruleFor = (fill) =>
    badgeRules.find((rule) => rule.selector.includes(`.${fill}`))?.body ?? "";
  // Kumo's default (inverted) and its solid colours: information, never ink.
  for (const fill of ["bg-kumo-badge-inverted", "bg-kumo-badge-blue", "bg-kumo-badge-neutral"]) {
    expect(ruleFor(fill), fill).toContain("background-color: var(--info);");
    expect(ruleFor(fill), fill).toContain("color: var(--on-info);");
  }
  // Kumo's grey (`secondary`) and its tints: the information tint, never grey.
  for (const fill of ["bg-kumo-fill", "bg-kumo-info-tint", "bg-kumo-success-tint"]) {
    expect(ruleFor(fill), fill).toContain("background-color: var(--info-wash);");
    expect(ruleFor(fill), fill).toContain("color: var(--info-text);");
  }
  expect(ruleFor("bg-kumo-badge-purple")).toContain("background-color: var(--change);");
  for (const { selector, body } of badgeRules) {
    expect(body, selector).not.toMatch(/background-color: var\(--(ink|inverse|surface-raised)\)/);
  }
});
