import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { BrandButton } from "./secretcity-button.tsx";

test("the shared button defaults to a primary action and safe button type", () => {
  const markup = renderToStaticMarkup(<BrandButton>Check Worker API</BrandButton>);

  expect(markup).toContain('type="button"');
  expect(markup).toContain("bg-(--kumo-button-emphasis-bg)");
  expect(markup).toContain("Check Worker API");
});
