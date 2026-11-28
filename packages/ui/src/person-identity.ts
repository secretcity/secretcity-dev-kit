/** The display fields for one person, as an app's directory stores them. */
export interface PersonIdentity {
  /** The person's full display name; 1 to 80 characters. */
  readonly displayName: string;
  /** What the person likes to be called; shown in place of `displayName` when set. */
  readonly preferredName?: string;
}

/** The name to show for a person: the preferred name when set, else the display name. */
export function nameToShow(person: Pick<PersonIdentity, "displayName" | "preferredName">): string {
  const preferred = person.preferredName?.trim();
  return preferred ? preferred : person.displayName;
}

/** Light, dark or follow-the-system colour mode choices a person can save. */
export const COLOR_MODES = ["system", "light", "dark"] as const;

/** One colour mode choice from `COLOR_MODES`. */
export type ColorMode = (typeof COLOR_MODES)[number];

/** Narrows an unknown value, such as a menu selection, to a colour mode. */
export function parseColorMode(value: unknown): ColorMode | undefined {
  return COLOR_MODES.find((mode) => mode === value);
}
