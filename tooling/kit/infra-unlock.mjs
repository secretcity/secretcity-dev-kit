// `vp run infra:unlock -- <lock id>`: a person clears a stale apply lock. Same environment checks as
// the apply (no runner, no agent, a terminal), no force: it refuses when the id is not the lock's,
// when the last heartbeat is less than 120 seconds old, or when the age cannot be told.
// Before clearing, the person checks the holder the refusal printed is not running.
import { clearStaleLock } from "./infra-lock.mjs";
import {
  EXIT,
  Stop,
  accountProblem,
  environmentProblem,
  escapeForDisplay,
  globalKeyProblem,
  namesProblem,
  parseUnlockArguments,
} from "./infra-guard.mjs";

const STAGE = "prod";

/** Runs the unlock. Ports: `env`, `stdinIsTTY`, `stdoutIsTTY`, `settings`, `verifyAccount`, `bucket`, `out`, `err`. */
export async function runUnlock(argv, ctx) {
  const { lockId } = parseUnlockArguments(argv);
  const environment = environmentProblem({
    env: ctx.env,
    stdinIsTTY: ctx.stdinIsTTY,
    stdoutIsTTY: ctx.stdoutIsTTY,
  });
  if (environment) throw new Stop(environment);
  const globalKey = globalKeyProblem(ctx.env);
  if (globalKey) throw new Stop(globalKey);
  const settings = ctx.settings();
  const names = namesProblem({ stack: settings.stack, stateStore: settings.stateStore });
  if (names) throw new Stop(names);
  const pin = accountProblem({
    stackKey: settings.stackKey,
    pinned: settings.pinnedAccount,
    fromEnvironment: settings.accountId,
  });
  if (pin) throw new Stop(pin);
  const access = await ctx.verifyAccount();
  if (access) throw new Stop(access);
  const result = await clearStaleLock({
    bucket: ctx.bucket,
    stack: settings.stack,
    stage: STAGE,
    lockId,
  });
  if (!result.cleared) throw new Stop(result.reason);
  ctx.out(
    `DONE: cleared the stale lock ${lockId} (held by ${escapeForDisplay(String(result.holder?.user ?? "?"))}@${escapeForDisplay(String(result.holder?.host ?? "?"))})`,
  );
  return EXIT.done;
}
