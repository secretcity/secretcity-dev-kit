import { DropdownMenu } from "@cloudflare/kumo/components/dropdown";
import { Button } from "@cloudflare/kumo/components/button";
import { SignOut, UserCircle } from "@phosphor-icons/react";
import { Avatar } from "./avatar.tsx";
import {
  COLOR_MODES,
  nameToShow,
  parseColorMode,
  type ColorMode,
  type PersonIdentity,
} from "./person-identity.ts";

const COLOR_MODE_LABELS: Record<ColorMode, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

/** Props for the header menu of the signed-in person. */
export interface CurrentUserMenuProps {
  /** The signed-in person from the app directory; `null` while it loads, which disables the menu. */
  readonly person: (PersonIdentity & { readonly email?: string; readonly role?: string }) | null;
  readonly colorMode: ColorMode;
  readonly onColorModeChange: (colorMode: ColorMode) => void;
  /** Where "Your profile" goes, such as the app's `/profile` page; left out, the item is not shown. */
  readonly profileHref?: string;
  /** Where "Sign out" goes; Cloudflare Access ends the session at this path. */
  readonly signOutHref?: string;
}

/**
 * The header menu of the signed-in person: avatar and preferred name, a link to their profile, the
 * colour mode choice and sign out. It holds no data of its own.
 */
export function CurrentUserMenu({
  colorMode,
  profileHref,
  onColorModeChange,
  person,
  signOutHref = "/cdn-cgi/access/logout",
}: CurrentUserMenuProps) {
  function handleColorModeChange(value: unknown) {
    const next = parseColorMode(value);
    if (next && next !== colorMode) onColorModeChange(next);
  }
  const name = person ? nameToShow(person) : "";

  return (
    <DropdownMenu>
      <DropdownMenu.Trigger
        render={
          <Button
            aria-label={person ? `Account menu for ${name}` : "Account menu"}
            disabled={!person}
            variant="ghost"
          >
            {person ? <Avatar person={person} size={24} /> : null}
            {person ? <span className="hidden max-w-40 truncate sm:inline">{name}</span> : null}
          </Button>
        }
      />
      <DropdownMenu.Content align="end" sideOffset={8}>
        <DropdownMenu.Group>
          <DropdownMenu.Label>{name || "Loading…"}</DropdownMenu.Label>
          {person?.email ? (
            <DropdownMenu.Label className="text-small text-ink-muted">
              {person.email}
            </DropdownMenu.Label>
          ) : null}
        </DropdownMenu.Group>
        {profileHref ? (
          <DropdownMenu.LinkItem href={profileHref} icon={UserCircle}>
            Your profile
          </DropdownMenu.LinkItem>
        ) : null}
        <DropdownMenu.Separator />
        <DropdownMenu.Group>
          <DropdownMenu.Label>Colour mode</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={colorMode} onValueChange={handleColorModeChange}>
            {COLOR_MODES.map((mode) => (
              <DropdownMenu.RadioItem key={mode} value={mode}>
                {COLOR_MODE_LABELS[mode]}
                <DropdownMenu.RadioItemIndicator />
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Group>
        <DropdownMenu.Separator />
        <DropdownMenu.LinkItem href={signOutHref} icon={SignOut}>
          Sign out
        </DropdownMenu.LinkItem>
      </DropdownMenu.Content>
    </DropdownMenu>
  );
}
