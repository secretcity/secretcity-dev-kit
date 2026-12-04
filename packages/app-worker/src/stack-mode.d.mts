export interface LoadedMode {
  readonly isLocalDev: boolean;
  readonly isEvaluation: boolean;
  readonly alchemyDev: string | undefined;
  readonly alchemyStage: string | undefined;
  readonly argv: readonly string[];
}
export const loadedMode: LoadedMode;
export function modeChange(
  snapshot?: LoadedMode,
  current?: { env: Record<string, string | undefined>; argv: readonly string[] },
): string;
export function requireUnchangedMode(
  snapshot?: LoadedMode,
  current?: { env: Record<string, string | undefined>; argv: readonly string[] },
): void;
