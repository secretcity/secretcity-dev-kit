export const EVALUATION_PLACEHOLDER: string;
export const LOCAL_DEV_PLACEHOLDER: string;
export function resolveAppSecret(
  name: string,
  options: {
    isEvaluation: boolean;
    isLocalDev: boolean;
    read: (name: string) => string | undefined;
  },
): string;
