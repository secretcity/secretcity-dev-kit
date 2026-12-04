import { Plus } from "@phosphor-icons/react";
import {
  AVATAR_SIZES,
  Avatar,
  BrandButton,
  Callout,
  EmptyState,
  ProfileSection,
  type CalloutKind,
  type PersonIdentity,
} from "@secretcity/ui";

const samplePerson: PersonIdentity = { displayName: "Ada Lovelace" };

const calloutKinds: readonly CalloutKind[] = ["note", "tip", "warning", "critical"];

/**
 * Shows the shell's building blocks that no other page shows: avatars, callouts and the empty
 * state. The rail is the app's own; the profile section is on the profile page.
 */
export function ShellPage() {
  return (
    <div className="flex flex-col gap-10">
      <ProfileSection
        title="Avatar"
        description="Square, in four sizes, showing the person's initials."
      >
        <div className="flex flex-wrap items-start gap-6">
          {AVATAR_SIZES.map((size) => (
            <figure className="m-0 flex flex-col items-start gap-2" key={size}>
              <span className="flex h-24 items-end">
                <Avatar person={samplePerson} size={size} />
              </span>
              <figcaption className="small text-ink-muted">{size} px</figcaption>
            </figure>
          ))}
        </div>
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
          headingLevel={3}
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
