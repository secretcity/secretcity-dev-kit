import type { AppRefusal } from "../lib/app-state.tsx";

/** Shown instead of every page when the Worker refused the signed-in person. */
export function AppRefusalPage({
  refusal,
  appName,
}: {
  readonly refusal: AppRefusal;
  readonly appName: string;
}) {
  return refusal === "not-in-allowed-group" ? (
    <section className="flex max-w-measure flex-col gap-3" aria-labelledby="refusal-title">
      <h2 id="refusal-title" className="text-h2 text-ink">
        Not on the list
      </h2>
      <p className="body text-ink-muted">
        You are signed in, but your address is not on the list of people who can use {appName}. Ask
        an administrator to add you.
      </p>
    </section>
  ) : refusal === "admission-refused" ? (
    <section className="flex max-w-measure flex-col gap-3" aria-labelledby="refusal-title">
      <h2 id="refusal-title" className="text-h2 text-ink">
        Turned off for you
      </h2>
      <p className="body text-ink-muted">
        {appName} is turned off for you. Ask an administrator if you need it.
      </p>
    </section>
  ) : (
    <section className="flex max-w-measure flex-col gap-3" aria-labelledby="refusal-title">
      <h2 id="refusal-title" className="text-h2 text-ink">
        Access check unavailable
      </h2>
      <p className="body text-ink-muted">
        {appName} could not check your access just now. Try again in a minute.
      </p>
    </section>
  );
}
