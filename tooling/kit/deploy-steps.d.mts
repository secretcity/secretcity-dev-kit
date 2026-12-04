// Types for the parts of deploy-steps.mjs that a TypeScript stack file imports.
export const STATE_STORE_WORKER: string;
export interface StateStoreSetting {
  readonly backend: "cloudflare" | "local";
  readonly workerName?: string;
  readonly domain?: string;
}
/** The state store service.yaml `alchemy.stateStore` selects, as the kit's tooling reads it. */
export function stateStoreFrom(manifest: unknown): StateStoreSetting;
