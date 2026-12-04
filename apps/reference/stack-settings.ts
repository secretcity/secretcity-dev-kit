// The reference site's stack settings: names that never change, and the one option that is off
// until a person turns it on. Erasable TypeScript only, so the stack (alchemy.run.ts), the kit's
// tooling and the offline plan all read the same file on Node without a build step.

/**
 * The Alchemy stack's name. Fixed here, never read from service.yaml, and different from the
 * app stack's (`service.yaml` `id`), so the two stacks keep separate state in the account's store
 * and one can never plan or destroy the other's resources.
 */
export const REFERENCE_STACK_NAME = "secretcity-dev-kit-reference";

/** The Worker's physical name: fixed, and different from the app's Worker. */
export const REFERENCE_WORKER_NAME = "secretcity-dev-kit-reference";

/**
 * The only stage. The site has one deployment, built from the `release` branch; it never has a
 * `pr-<n>` stage, so a pull request never deploys it.
 */
export const REFERENCE_STAGE = "prod";

/** The branch the owner moves to each release tag. The site is applied only from this branch. */
export const REFERENCE_RELEASE_BRANCH = "release";

/**
 * The environment variable that turns the custom domain on. Empty (the default) leaves the site on
 * its workers.dev address only. Set to `kit.secretcity.dev` in the owner's apply (docs/reference-site.md).
 */
export const REFERENCE_DOMAIN_VARIABLE = "KIT_REFERENCE_DOMAIN";

/**
 * The hostnames the site may be served on: `kit.secretcity.dev` itself, or one label under it
 * (`next.kit.secretcity.dev`). Every other name under `secretcity.dev` (`www.`, `board.`, the apex)
 * and anything deeper is refused. A fork of the kit that publishes its own reference site changes
 * this one line.
 */
const SITE_HOSTNAME = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)?kit\.secretcity\.dev$/;

/**
 * Reads the custom domain from a plain value: empty or only spaces means off. Anything else must
 * be `kit.secretcity.dev` or one label under it: lowercase, with no scheme, path, port, wildcard,
 * comma or trailing dot. Throws a message that names the variable.
 */
export function readReferenceDomain(value: string | undefined): string {
  const domain = (value ?? "").trim();
  if (domain === "") return "";
  if (!SITE_HOSTNAME.test(domain)) {
    throw new Error(
      `${REFERENCE_DOMAIN_VARIABLE} must be empty, or kit.secretcity.dev, or one label under it such as next.kit.secretcity.dev (no other name, and no scheme, path, port or wildcard).`,
    );
  }
  return domain;
}

/** True when `stage` is the one stage this stack deploys. */
export function isReferenceStage(stage: string): boolean {
  return stage === REFERENCE_STAGE;
}
