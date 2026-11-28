import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { ApplicationBrand } from "./application-logo.tsx";

test("the default brand is the generated tile, black on light and white on dark, with no wordmark", () => {
  const markup = renderToStaticMarkup(
    <ApplicationBrand applicationTitle="Agent dev kit" logoUrl="" family="secretcity.dev" />,
  );

  expect(markup).toContain('aria-label="Agent dev kit logo"');
  expect(markup).toContain('class="app-tile-on-light size-full" src="/brand/mark-dark.svg"');
  expect(markup).toContain('class="app-tile-on-dark size-full" src="/brand/mark-light.svg"');
  expect(markup).toContain("secretcity.dev");
  expect(markup).not.toContain("wordmark");
});

test("custom app branding keeps the app title beside its custom logo", () => {
  const markup = renderToStaticMarkup(
    <ApplicationBrand applicationTitle="Example App" logoUrl="/brand/example.svg" />,
  );

  expect(markup).toContain("Example App");
  expect(markup).toContain('src="/brand/example.svg"');
});

test("an empty family hides the second line", () => {
  const markup = renderToStaticMarkup(
    <ApplicationBrand applicationTitle="Example App" logoUrl="" family="" />,
  );

  expect(markup.match(/class="nav truncate/g)).toHaveLength(1);
});
