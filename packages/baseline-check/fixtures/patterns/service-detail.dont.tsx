import { SectionSubnav } from "../../../../packages/ui/src/section-subnav.tsx";

/** The same component, reached by a path into the package's folders. */
export function DetailTabs({ path }: { readonly path: string }) {
  return (
    <SectionSubnav
      ariaLabel="Service pages"
      currentPath={path}
      items={[{ href: "/services/a", label: "Overview" }]}
    />
  );
}
