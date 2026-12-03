/** Where the site is published. */
export const SITE_ORIGIN = "https://kit.secretcity.dev";

/** The public repository every source link points into. */
export const SOURCE_REPOSITORY = "https://github.com/secretcity/secretcity-dev-kit";

/** Which release the site shows: the version in the root `package.json`, its tag and its commit. */
export interface ReleaseInfo {
  /** The version without a `v`, for example `1.2.0`. */
  readonly release: string;
  /** The Git tag of that release, for example `v1.2.0`. */
  readonly tag: string;
  /** The full commit the site was built from, or `unknown` when Git was not available. */
  readonly commit: string;
}

/** A link to a file of the kit, pinned to a release tag so it still reads the same later. */
export function sourceUrl(tag: string, repositoryPath: string): string {
  return `${SOURCE_REPOSITORY}/blob/${tag}/${repositoryPath}`;
}

/** A link to a page of the site. */
export function pageUrl(route: string): string {
  return `${SITE_ORIGIN}${route}`;
}
