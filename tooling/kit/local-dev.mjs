// The one place the kit builds the command line of local development (`vp run dev`).
//
// It is not part of `alchemyInvocation` (state-store.mjs): that function refuses `alchemy dev`,
// because in Alchemy's own hands dev mode creates or upgrades the account's state store even with CI
// set (alchemy/src/Cli/exec.ts:78). This invocation cannot do that, by construction:
//
// - every Cloudflare, Alchemy and kit variable is removed from the child's environment, so it holds
//   no account credential and no stage override;
// - `.env` is replaced by an empty file (`--env-file /dev/null`), so none comes in through it;
// - the stage is `local`, and the stack (alchemy.run.ts) keeps Alchemy's state under `.alchemy/`
//   whenever Alchemy sets ALCHEMY_DEV (docs/state.md), so dev never reads or writes the store;
// - it takes no caller arguments, and refuses any given rather than dropping it;
// - telemetry stays off: DO_NOT_TRACK=1 is always set, and a person's ALCHEMY_TELEMETRY_DISABLED
//   passes through, the one Alchemy variable that does.
//
// D1 migrations in `migrations/` are applied to the local database by Alchemy itself.
export const LOCAL_STAGE = "local";

const CREDENTIAL_NAMES = /^(?:CLOUDFLARE_|ALCHEMY_|KIT_|BASELINE_CHECK_)/;
/** The one variable of those that survives: a person's telemetry opt-out. */
const KEPT = ["ALCHEMY_TELEMETRY_DISABLED"];

/** Returns `{ command, args, env }` for `spawnSync`. The base environment is never mutated. */
export function localDevInvocation({ env = {}, args = [] } = {}) {
  if (args.length > 0) {
    throw new Error("refusing: local dev takes no arguments.");
  }
  const child = Object.fromEntries(
    Object.entries(env).filter(([name]) => KEPT.includes(name) || !CREDENTIAL_NAMES.test(name)),
  );
  return {
    command: "vp",
    args: ["exec", "alchemy", "dev", "--stage", LOCAL_STAGE, "--env-file", "/dev/null"],
    env: { ...child, CI: "true", DO_NOT_TRACK: "1" },
  };
}
