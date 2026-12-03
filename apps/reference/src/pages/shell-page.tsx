import { Sidebar } from "@cloudflare/kumo/components/sidebar";
import { ChartLineUp, GearSix, House, Plus, Users, Wallet } from "@phosphor-icons/react";
import {
  AVATAR_SIZES,
  Avatar,
  BrandButton,
  Callout,
  EmptyState,
  PrimarySidebar,
  type PrimaryNavGroup,
  ProfileFieldRow,
  ProfileLinkList,
  ProfileSection,
  type CalloutKind,
  type PersonIdentity,
} from "@secretcity/ui";

const samplePerson: PersonIdentity = { displayName: "Ada Lovelace" };

/** Two labelled groups of icon links, the second admin-only, as an app passes them to `AppFrame`. */
const exampleNavigation: readonly PrimaryNavGroup[] = [
  {
    label: "Workspace",
    items: [
      { href: "#overview", label: "Overview", icon: House },
      { href: "#accounts", label: "Accounts", icon: Wallet },
      { href: "#reports", label: "Reports", icon: ChartLineUp },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "#members", label: "Members", icon: Users },
      { href: "#settings", label: "Settings", icon: GearSix },
    ],
  },
];

const calloutKinds: readonly CalloutKind[] = ["note", "tip", "warning", "critical"];

/** Shows the package shell's building blocks in place: avatars, profile components, callouts. */
export function ShellPage() {
  return (
    <div className="flex flex-col gap-10">
      <ProfileSection
        title="Primary navigation"
        description="The left sidebar holds primary navigation as labelled groups of icon links, with the tile and app name in a header that lines up with the top bar. It collapses to icons and opens on hover or focus. Under 768px it slides in over the page from the button in the header bar, so this sample shows from 768px."
      >
        <div className="relative hidden h-[26rem] overflow-hidden border border-line md:block">
          <Sidebar.Provider collapsible="icon" contained defaultOpen peekable variant="sidebar">
            <PrimarySidebar
              brand={{ applicationTitle: "Example", family: "secretcity.dev" }}
              currentPath="#accounts"
              groups={exampleNavigation}
            />
          </Sidebar.Provider>
        </div>
      </ProfileSection>

      <ProfileSection
        title="Avatar"
        description="Square, in four sizes, showing the person's initials."
      >
        <div className="flex flex-wrap items-end gap-6">
          {AVATAR_SIZES.map((size) => (
            <figure className="m-0 flex flex-col items-start gap-2" key={size}>
              <Avatar person={samplePerson} size={size} />
              <figcaption className="label">{size}px</figcaption>
            </figure>
          ))}
        </div>
      </ProfileSection>

      <ProfileSection
        title="Profile section, rows and links"
        description="The layout of a profile page."
      >
        <dl className="m-0">
          <ProfileFieldRow label="Headline" hint="Up to 120 characters.">
            Analyst of the engine
          </ProfileFieldRow>
          <ProfileFieldRow label="Timezone">Europe/London</ProfileFieldRow>
        </dl>
        <ProfileLinkList
          links={[
            { label: "Notes", url: "https://example.com/notes", kind: "website" },
            { label: "Mail", url: "mailto:ada@example.com", kind: "email" },
          ]}
          onAdd={() => {}}
          onRemove={() => {}}
        />
      </ProfileSection>

      <ProfileSection
        title="Callouts"
        description="Told apart by word and icon; only critical takes red."
      >
        <div className="flex flex-col gap-3">
          {calloutKinds.map((kind) => (
            <Callout key={kind} kind={kind} title={`A ${kind} callout`}>
              Say what happened and what to do about it.
            </Callout>
          ))}
        </div>
      </ProfileSection>

      <ProfileSection title="Empty state">
        <EmptyState
          action={
            <BrandButton>
              <Plus aria-hidden={true} size={16} />
              Add the first one
            </BrandButton>
          }
          description="Nothing has been added yet."
          title="No items yet"
        />
      </ProfileSection>
    </div>
  );
}
