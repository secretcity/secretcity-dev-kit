import { useEffect, useState } from "react";

/** Props for the app tile in the 32px logo slot. */
export interface ApplicationLogoProps {
  /** The app's display name, used for the accessible name "<name> logo". */
  readonly applicationTitle: string;
  /** Tailwind size classes for the slot; the default is the 32px header slot. */
  readonly className?: string;
  /** Same-origin custom logo path; empty string uses the generated letter tile. */
  readonly logoUrl?: string;
  /** Generated tile drawn on light surfaces (black). */
  readonly tileOnLightSrc?: string;
  /** Generated tile drawn on dark surfaces (white). */
  readonly tileOnDarkSrc?: string;
}

/**
 * The app's logo slot: the generated letter tile, or a same-origin custom logo.
 * The tile is black on light surfaces and white on dark ones; its red full stop is the view's one red.
 */
export function ApplicationLogo({
  applicationTitle,
  className = "size-8",
  logoUrl = "",
  tileOnDarkSrc = "/brand/mark-light.svg",
  tileOnLightSrc = "/brand/mark-dark.svg",
}: ApplicationLogoProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const hasCustomLogo = logoUrl.length > 0 && !imageFailed;

  useEffect(() => setImageFailed(false), [logoUrl]);

  return (
    <span
      aria-label={`${applicationTitle} logo`}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-none ${className}`}
      role="img"
    >
      {hasCustomLogo ? (
        <img
          alt=""
          className="size-full object-contain"
          onError={() => setImageFailed(true)}
          src={logoUrl}
        />
      ) : (
        <>
          <img alt="" className="app-tile-on-light size-full" src={tileOnLightSrc} />
          <img alt="" className="app-tile-on-dark size-full" src={tileOnDarkSrc} />
        </>
      )}
    </span>
  );
}

/** Props for the app chrome lockup: tile, app name and family name. */
export interface ApplicationBrandProps extends ApplicationLogoProps {
  /** Extra classes for the lockup wrapper. */
  readonly wrapperClassName?: string;
  /** Family name below the app name, such as `secretcity.dev`; empty hides the second line. */
  readonly family?: string;
  /** Extra classes for the text column, for example to hide it when a sidebar collapses. */
  readonly textClassName?: string;
}

/**
 * The app chrome lockup: the logo in the 32px slot, the app name in `nav` and ink, and the family
 * name below it in `nav` and ink-muted. The tile is never paired with a wordmark.
 */
export function ApplicationBrand({
  family = "",
  textClassName = "",
  wrapperClassName = "",
  ...logoProps
}: ApplicationBrandProps) {
  return (
    <span className={`flex min-w-0 items-center gap-3 ${wrapperClassName}`}>
      <ApplicationLogo {...logoProps} />
      <span className={`flex min-w-0 flex-col ${textClassName}`}>
        <span className="nav truncate text-ink">{logoProps.applicationTitle}</span>
        {family ? <span className="nav truncate">{family}</span> : null}
      </span>
    </span>
  );
}
