/** Access service-token headers for the Preview, and the secret values to keep out of any output. */
export interface AccessCredentials {
  /** Headers that sign a request in as the verifier. Sent to the Preview's own origin only. */
  readonly headers: Readonly<Record<string, string>>;
  /** Values that must never be logged or written to a report. */
  readonly secrets: readonly string[];
}

/**
 * Reads `PREVIEW_VERIFIER_CLIENT_ID` and `PREVIEW_VERIFIER_CLIENT_SECRET`. With neither set the
 * request carries no Access headers (a local `cf dev` server needs none); with only one set it
 * is an error, because a half credential would fail with a confusing sign-in page.
 */
export function readAccessCredentials(
  env: Readonly<Record<string, string | undefined>>,
): AccessCredentials {
  const clientId = env.PREVIEW_VERIFIER_CLIENT_ID?.trim() ?? "";
  const clientSecret = env.PREVIEW_VERIFIER_CLIENT_SECRET?.trim() ?? "";
  if (clientId === "" && clientSecret === "") return { headers: {}, secrets: [] };
  if (clientId === "" || clientSecret === "") {
    throw new Error(
      "preview-verify: set both PREVIEW_VERIFIER_CLIENT_ID and PREVIEW_VERIFIER_CLIENT_SECRET, or neither.",
    );
  }
  return {
    headers: { "CF-Access-Client-Id": clientId, "CF-Access-Client-Secret": clientSecret },
    secrets: [clientId, clientSecret],
  };
}
