export const PREVIEW_STAGE_PATTERN: RegExp;
export const MAX_PULL_REQUEST_NUMBER: number;
export function isPreviewStage(stage: unknown): stage is `pr-${number}`;
export function previewStageName(n: number): `pr-${number}`;
export function previewWorkerName(stackId: string, stage: string): string;
export const PRODUCTION_STAGE: "prod";
export type StageKind = "local" | "production" | "preview";
export const LOCAL_STAGE: "local";
export function stageKind(stage: string, options: { isLocalDev: boolean }): StageKind;
export function workerNameFor(kind: StageKind, stackId: string, stage: string): string;
export function resourceNameFor(
  kind: StageKind,
  stackId: string,
  stage: string,
  base: string,
): string;
export function appEnvironmentFor(kind: StageKind): string;
export function previewSignInFrom(environment: Record<string, string | undefined>): {
  accessAudience: string;
  accessTeamDomain: string;
  agentClientId: string;
};
export function stageFromArgv(argv: readonly string[]): string;
export function isPreviewRun(input: {
  argv: readonly string[];
  env: Record<string, string | undefined>;
}): boolean;
