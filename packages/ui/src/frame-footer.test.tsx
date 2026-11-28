import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { footerItemsThatFit, FrameFooter } from "./frame-footer.tsx";

test("every item that fits stays on the line", () => {
  // 100 + 20 + 100 + 20 + 100 = 340
  expect(footerItemsThatFit([100, 100, 100], 340)).toBe(3);
  expect(footerItemsThatFit([100, 100, 100], 1000)).toBe(3);
  expect(footerItemsThatFit([], 0)).toBe(0);
});

test("items that do not fit fold away from the right, keeping room for the menu button", () => {
  // One pixel short of all three: the third folds, and the menu button (32 + 20) needs its room.
  expect(footerItemsThatFit([100, 100, 100], 339)).toBe(2);
  // Two items and the button need 100 + 20 + 100 + 52 = 272.
  expect(footerItemsThatFit([100, 100, 100], 272)).toBe(2);
  expect(footerItemsThatFit([100, 100, 100], 271)).toBe(1);
  expect(footerItemsThatFit([100, 100, 100], 152)).toBe(1);
  expect(footerItemsThatFit([100, 100, 100], 151)).toBe(0);
  expect(footerItemsThatFit([100, 100, 100], 0)).toBe(0);
});

test("the footer is a 64px single line on chrome, and its measuring copy is out of reach", () => {
  const markup = renderToStaticMarkup(
    <FrameFooter
      items={[{ key: "built", content: <a href="/about">Built with the kit</a> }]}
      lockup="Example · secretcity.dev"
    />,
  );
  const tag = markup.slice(0, markup.indexOf(">"));
  for (const name of ["h-16", "bg-chrome", "border-t", "whitespace-nowrap", "overflow-hidden"]) {
    expect(tag.split(/[\s"]/), name).toContain(name);
  }
  expect(markup).toMatch(/aria-hidden="true"[^>]*inert=""|inert=""[^>]*aria-hidden="true"/);
  expect(markup).toContain('data-frame-footer-item="built"');
  // With every item fitting there is no menu.
  expect(markup).not.toContain("data-frame-footer-menu");
});

test("the measuring copy is zero wide and clipped, so it never widens the row's scroll width at 390 px", () => {
  const markup = renderToStaticMarkup(
    <FrameFooter
      items={[{ key: "built", content: <a href="/about">Built with the kit</a> }]}
      lockup="Example · secretcity.dev"
    />,
  );
  const measure = markup.match(/<div[^>]*aria-hidden="true"[^>]*>/)?.[0] ?? "";
  for (const name of ["absolute", "w-0", "overflow-hidden"]) {
    expect(measure.split(/[\s"]/), name).toContain(name);
  }
});
