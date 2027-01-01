export const MAX_PULL_REQUEST_NUMBER: number;
export const PREVIEW_STAGE_PATTERN: RegExp;
export const OWNER_MARKER_PATTERN: RegExp;
export const TOKEN_WARNING_DAYS: number;
export const PREVIEW_STATE_STORE: Readonly<{ backend: "cloudflare"; workerName: string }>;
export const REFUSALS: Readonly<Record<PreviewRefusal, string>>;
export type PreviewRefusal =
  | "NOT_IN_CI"
  | "WRONG_TRIGGER"
  | "WRONG_ACTION"
  | "FORK"
  | "EVENT_NUMBER_INVALID"
  | "STAGE_NOT_PREVIEW"
  | "STAGE_NUMBER_MISMATCH"
  | "WORKER_NAME_TOO_LONG"
  | "ACCOUNT_VARIABLE_EMPTY"
  | "ACCOUNT_VARIABLE_INVALID"
  | "ACCOUNT_IS_PRODUCTION"
  | "ACCOUNT_STEERED"
  | "TOKEN_MISSING"
  | "TOKEN_NOT_ACTIVE"
  | "TOKEN_ACCOUNT_MISMATCH"
  | "CLOUDFLARE_UNREADABLE"
  | "ACCESS_VALUE_INVALID"
  | "STATE_STORE_NOT_CURRENT"
  | "STATE_BACKEND_LOCAL"
  | "STATE_STORE_NOT_PREVIEW_DEFAULT"
  | "STATE_UNREADABLE"
  | "STAGE_OWNED_ELSEWHERE"
  | "PREVIEW_URL_INVALID"
  | "PLAN_TOUCHES_OTHER_NAMES"
  | "NOT_EMPTY_AFTER_DESTROY";
export class PreviewGuardError extends Error {
  constructor(code: PreviewRefusal, detail?: string);
  readonly code: PreviewRefusal;
}
export function isPreviewStage(stage: unknown): stage is `pr-${number}`;
export function previewStageName(n: number): `pr-${number}`;
export function previewWorkerName(stackId: string, stage: string): string;
export function ownerMarker(forge: "github" | "gitlab", repositoryId: number, n: number): string;
export interface PullRequestContext {
  forge: "github" | "gitlab";
  number: number;
  stage: `pr-${number}`;
  owner: string;
  action: "deploy" | "teardown";
  headSha: string;
}
export function readPullRequestContext(
  forge: "github" | "gitlab",
  input: { env: Record<string, string | undefined>; event?: unknown },
): PullRequestContext;
export function assertInCi(input: {
  env: Record<string, string | undefined>;
  dryRun: boolean;
}): void;
export interface GuardInput {
  stage: unknown;
  stackId: string;
  context: PullRequestContext;
  variables: {
    previewAccountId: string | undefined;
    productionAccountId: string | undefined;
    accessTeamDomain: string | undefined;
    accessAud: string | undefined;
    verifierClientId: string | undefined;
  };
  token: string | undefined;
  tokenCheck?: {
    verify: { httpStatus: number; success: boolean; status?: string; expiresOn?: string };
    accounts: { httpStatus: number; success: boolean; ids: string[] };
  };
  store?: "current" | "missing" | "outdated" | "unknown";
  stateBackend: "cloudflare" | "local";
  stateStore: { backend: string; workerName?: string; domain?: string };
  stageState?:
    | { exists: false }
    | { exists: true; outputs: Record<string, unknown> | undefined }
    | { unreadable: true };
  ambientEnv: Record<string, string | undefined>;
  now: Date;
}
export function checkPreviewInputs(
  input: GuardInput,
  phase?: "precheck" | "token" | "store" | "state",
): { tokenExpires: string };
export function guardDeploy(input: GuardInput): {
  stage: `pr-${number}`;
  childEnv: Record<string, string>;
  tokenExpires: string;
};
export function guardTeardown(input: GuardInput):
  | {
      action: "destroy";
      stage: `pr-${number}`;
      childEnv: Record<string, string>;
      tokenExpires: string;
    }
  | { action: "nothing"; reason: string; tokenExpires: string };
export function validatePreviewUrl(url: unknown, input: { stackId: string; stage: string }): string;
export const PREVIEW_PLAN_TYPES: readonly string[];
export const PREVIEW_NAME_PROPS: readonly string[];
export const PREVIEW_FORBIDDEN_PROPS: Readonly<Record<string, readonly string[]>>;
export function chosenStoreProblem(chosen: unknown): string;
export function planNamesProblem(
  rows: unknown,
  stage: string,
  resolvedQueueIds?: ReadonlyMap<string, string>,
): string;
export function buildChildEnv(input: GuardInput): Record<string, string>;
