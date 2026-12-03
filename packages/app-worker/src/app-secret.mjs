// How the stack turns an app secret (`context.secret("APP_API_KEY")` in infra/app.ts) into the text
// it binds. This is the one place that treats secrets specially; the README of baseline-check
// describes it. No value is ever read, printed or put in a message here: only names.

/** Names that belong to the deployer or the tooling and are never an app's secret. */
const REFUSED_NAMES = /^(?:CLOUDFLARE_|ALCHEMY_|BASELINE_CHECK_)/i;

/** The text bound while `baseline-check` evaluates the stack: the value is never read then. */
export const EVALUATION_PLACEHOLDER = "baseline-check-evaluation";

/** The text bound under `alchemy dev` when the variable is unset, so local development starts. */
export const LOCAL_DEV_PLACEHOLDER = "local-dev-unset";

/**
 * The text to bind for the secret `name`.
 *
 * - While `baseline-check` evaluates the stack (`isEvaluation`) the value is not needed and is not
 *   read: the placeholder is returned.
 * - Under `alchemy dev` (`isLocalDev`) an unset or empty value falls back to a placeholder.
 * - Otherwise (a real plan or deploy) an unset or empty value throws, naming the secret and where
 *   to set it, so an empty secret is never uploaded.
 *
 * `read` returns the environment's value, or undefined. It is not called during an evaluation.
 */
export function resolveAppSecret(name, { isEvaluation, isLocalDev, read }) {
  if (REFUSED_NAMES.test(name)) {
    throw new Error(
      `${name} cannot be an app secret: the deploy credential and the tooling's own variables (CLOUDFLARE_*, ALCHEMY_*, BASELINE_CHECK_*) must never be bound into the Worker. Choose another name, such as APP_API_KEY.`,
    );
  }
  if (isEvaluation) return EVALUATION_PLACEHOLDER;
  const value = read(name);
  if (typeof value === "string" && value.trim() !== "") return value;
  if (isLocalDev) return LOCAL_DEV_PLACEHOLDER;
  throw new Error(
    `The secret ${name} is not set. Export ${name} in the shell that runs the plan or deploy (docs/first-deploy.md, "Secrets, if the app has any"), then run it again. Nothing was uploaded.`,
  );
}
