import { SectionSubnav } from "@secretcity/ui";

/** Components come from the @secretcity/ui package, by name. */
export function DetailTabs({ path }: { readonly path: string }) {
  return (
    <SectionSubnav
      ariaLabel="Service pages"
      currentPath={path}
      items={[{ href: "/services/a", label: "Overview" }]}
    />
  );
}
