import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { SectionSubnav } from "./section-subnav.tsx";

test("section sub-navigation renders sibling routes and marks the current page", () => {
  const markup = renderToStaticMarkup(
    <SectionSubnav
      ariaLabel="Kumo section pages"
      currentPath="/kumo/components"
      items={[
        { href: "/kumo", label: "Overview" },
        { href: "/kumo/components", label: "Components" },
        { href: "/kumo/metrics", label: "Graphics & metrics" },
      ]}
    />,
  );

  expect(markup).toContain('aria-label="Kumo section pages"');
  expect(markup).toContain("w-fit max-w-full overflow-x-auto");
  expect(markup).not.toContain("w-full max-w-7xl");
  expect(markup).toContain('role="tablist"');
  expect(markup).toContain('role="tab"');
  expect(markup).toContain('href="/kumo"');
  expect(markup).toContain('href="/kumo/metrics"');
  expect(markup).toContain('aria-current="page"');
  expect(markup).toContain("Graphics &amp; metrics");
});

test("section sub-navigation draws each tab through renderLink", () => {
  const markup = renderToStaticMarkup(
    <SectionSubnav
      ariaLabel="Admin section pages"
      currentPath="/admin"
      items={[
        { href: "/admin", label: "Overview" },
        { href: "/admin/users", label: "Users" },
      ]}
      renderLink={(props) => <a data-router-link="" {...props} />}
    />,
  );
  expect(markup.match(/data-router-link/g)).toHaveLength(2);
  expect(markup).toContain('href="/admin/users"');
  expect(markup).toContain('aria-current="page"');
});
