/**
 * The deployment record: what `vp run deploy` learned from the Alchemy stack and wrote to
 * `deployment.json` beside `cloudflare.config.ts` (the D1 ids and the Access application's
 * audience). Nothing in it is secret; commit it so a build elsewhere (Workers Builds) binds the
 * same resources. A fresh copy holds placeholders: the ids are the `00000000-…` values baseline
 * BL-603 warns about, and the audience is empty, so the Worker answers 503 (fail closed).
 * Node only (config time); see sign-in-settings.ts for why Node is declared, not imported.
 */
export interface DeploymentRecord {
  readonly productionDatabaseId: string;
  readonly previewDatabaseId: string;
  /** The Access application's AUD tag, or empty before the first deploy. */
  readonly accessAudience: string;
}

declare const process: {
  getBuiltinModule(id: "node:fs"): {
    readFileSync(path: URL | string, encoding: "utf8"): string;
  };
};

/** The placeholder record a fresh copy carries. */
export const PLACEHOLDER_DEPLOYMENT: DeploymentRecord = {
  productionDatabaseId: "00000000-0000-4000-8000-000000000001",
  previewDatabaseId: "00000000-0000-4000-8000-000000000002",
  accessAudience: "",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const AUDIENCE = /^[0-9a-f]{64}$/;

/** Parses a deployment record; throws on anything malformed so a bad file fails the build. */
export function parseDeploymentRecord(value: unknown): DeploymentRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("deployment.json must be an object.");
  }
  const record = value as Record<string, unknown>;
  const text = (key: string) => (typeof record[key] === "string" ? (record[key] as string) : "");
  const productionDatabaseId = text("productionDatabaseId");
  const previewDatabaseId = text("previewDatabaseId");
  const accessAudience = text("accessAudience");
  if (!UUID.test(productionDatabaseId) || !UUID.test(previewDatabaseId)) {
    throw new Error("deployment.json: the database ids must be D1 ids.");
  }
  if (productionDatabaseId === previewDatabaseId) {
    throw new Error("deployment.json: production and Preview must use different databases.");
  }
  if (accessAudience !== "" && !AUDIENCE.test(accessAudience)) {
    throw new Error("deployment.json: accessAudience must be an Access AUD tag, or empty.");
  }
  return { productionDatabaseId, previewDatabaseId, accessAudience };
}

/** Reads the record at `file`; throws when it is missing or malformed. */
export function readDeploymentRecord(file: URL | string): DeploymentRecord {
  const text = process.getBuiltinModule("node:fs").readFileSync(file, "utf8");
  return parseDeploymentRecord(JSON.parse(text));
}
