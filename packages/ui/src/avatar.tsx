import { nameToShow, type PersonIdentity } from "./person-identity.ts";

/** The avatar edge lengths in pixels: 24 in dense rows, 32 in the header, 48 in lists, 96 on profiles. */
export const AVATAR_SIZES = [24, 32, 48, 96] as const;

/** One avatar edge length from `AVATAR_SIZES`. */
export type AvatarSize = (typeof AVATAR_SIZES)[number];

const SIZE_CLASSES: Record<AvatarSize, string> = {
  24: "size-6 text-label",
  32: "size-8 text-label",
  48: "size-12 text-h3",
  96: "size-24 text-h1",
};

/** Up to two capital letters from the first and last words of a name, for the no-photo fallback. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  const first = words[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1] ?? "") : "";
  return (Array.from(first)[0] ?? "") + (Array.from(last)[0] ?? "");
}

/** Props for a person's square avatar. */
export interface AvatarProps {
  readonly person: PersonIdentity;
  /** Edge length in pixels; default 32. */
  readonly size?: AvatarSize;
  /** Extra classes for the avatar box. */
  readonly className?: string;
}

/**
 * A person's square avatar: their initials on a raised surface. The box is decorative beside a
 * visible name, so pair it with the name in text.
 */
export function Avatar({ className = "", person, size = 32 }: AvatarProps) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-none border border-line bg-surface-raised font-semibold text-ink select-none ${SIZE_CLASSES[size]} ${className}`}
      data-avatar-size={size}
    >
      {initialsOf(nameToShow(person))}
    </span>
  );
}
