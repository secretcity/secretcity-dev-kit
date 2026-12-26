// `vp run infra:apply <code>`: the guarded production apply, as a function of a context so every
// refusal path runs in a test (infra-apply.test.mjs). docs/design/guarded-apply.md is the contract:
// the steps below are its table, in order, with these changes the reviews asked for:
//
//   - the repository the apply runs from is the one `state:bootstrap` recorded in the retained
//     bucket, not a file the branch could change: `runApply` (the person's side) reads the record,
//     makes a fresh clone of it at the branch tip and runs `runApplyEngine` from that clone, in its
//     own process (infra-clone.mjs, infra-child.mjs). Only the engine side loads the stack and Alchemy;
//     the checkout's own guard half, `vp` and `node_modules` are trusted, and its state is not used;
//   - the person types the stage name before anything changes;
//   - `confirmStoreCurrent` runs right before the apply, and the engine refuses to apply without
//     its token;
//   - Ctrl-C and a termination signal release the lock (only this run's own: the holder is read
//     first), and a second one leaves it.
//
// Exit codes: 2 usage, 3 stopped before the account changed, 5 the apply began and did not finish
// cleanly. The ports are described in infra-plan.mjs; this file adds `env`, `stdinIsTTY`,
// `stdoutIsTTY`, `recordedRepository`, `checkoutForApply`, `installFrozen`, `verifyAccount`,
// `confirmStore`, `ask`, `signals`, `exitNow`, `clock`, `timers`, `host`, `user`, `pid`, `bucket`.
import { acquireLock } from "./infra-lock.mjs";
import { launchInClone } from "./infra-clone.mjs";
import {
  stackFlagFor,
  stackNameProblem,
  stateBackendProblem,
  stateStoreProblem,
} from "./infra-stacks.mjs";
import { providerD1Type } from "./d1-type.mjs";
import { flaggedStatements } from "./migration-check.mjs";
import {
  EXIT,
  Stop,
  accountProblem,
  environmentProblem,
  escapeForDisplay,
  globalKeyProblem,
  namesProblem,
  parseApplyArguments,
  toolProblem,
} from "./infra-guard.mjs";
import { adoptionNote, adoptionProblem } from "./infra-adopt.mjs";
import { exportDocument, exportKeyFor, writeStateExport } from "./infra-export.mjs";
import { NotHashable, planCode, planDocument } from "./plan-code.mjs";
import {
  countDestroys,
  destroyLines,
  planBody,
  rowLines,
  stateStoreHash,
  summarizeDocument,
} from "./infra-plan.mjs";
import { baselineCheckRefusal, exportBucketName } from "./state-store.mjs";

export const STAGE = "prod";

const changes = (summary) =>
  summary.create +
  summary.update +
  summary.adopted +
  summary.replace +
  summary.delete +
  summary.orphaned +
  summary.run;

/**
 * The checks that come before any change, made twice by the process that prompts (before and after
 * the frozen install) and once more by the process that plans and applies. Resolves
 * `{ settings, store, commit }` or throws a Stop.
 */
async function preflight(ctx, { inClone }) {
  const environment = environmentProblem({
    env: ctx.env,
    stdinIsTTY: ctx.stdinIsTTY,
    stdoutIsTTY: ctx.stdoutIsTTY,
  });
  if (environment) throw new Stop(environment);
  const globalKey = globalKeyProblem(ctx.env);
  if (globalKey) throw new Stop(globalKey);
  // The same refusal `vp run deploy` had: a shell that carries BASELINE_CHECK_* is a checker's, and a
  // run in it could bind a placeholder instead of the person's secrets.
  const leftover = baselineCheckRefusal(ctx.env ?? {});
  if (leftover !== "") throw new Stop(leftover);

  const settings = ctx.settings();
  const names = namesProblem({ stack: settings.stack, stateStore: settings.stateStore });
  if (names) throw new Stop(names);
  // The settings that run (in the clone, the clone's service.yaml) may not keep state in a folder
  // that is deleted afterwards, whatever the person's own checkout said.
  const backend = stateBackendProblem(settings.stateStore);
  if (backend) throw new Stop(backend);
  const pin = accountProblem({
    stackKey: settings.stackKey,
    pinned: settings.pinnedAccount,
    fromEnvironment: settings.accountId,
  });
  if (pin) throw new Stop(pin);
  const tools = toolProblem(settings.tools);
  if (tools) throw new Stop(tools);
  const access = await ctx.verifyAccount();
  if (access) throw new Stop(access);

  const store = await ctx.storeCheck();
  if (store.store !== "current") {
    throw new Stop(
      `the state store is ${store.store}${store.reason ? ` (${store.reason})` : ""}. Run vp run state:bootstrap (a person's step); an apply never creates or upgrades it`,
    );
  }
  if (store.bucket === "public")
    throw new Stop(
      `the export bucket ${store.bucketName} is reachable from the internet and holds decrypted state; turn public access off first (docs/state.md)`,
    );
  if (store.bucket !== "present")
    throw new Stop(
      `the retained export bucket ${store.bucketName} is ${store.bucket}. Run vp run state:bootstrap`,
    );
  if (store.bucketName !== exportBucketName(settings.stateStore.workerName)) {
    throw new Stop("the retained bucket the check read is not the one this store names");
  }

  const record = await ctx.recordedRepository();
  if (record?.problem || !record?.remote) {
    throw new Stop(
      record?.problem ??
        "the retained bucket has no record of which repository this stack belongs to. Run vp run state:bootstrap, which records it",
    );
  }
  if (record.repository !== settings.repository) {
    throw new Stop(
      `service.yaml repository (${escapeForDisplay(String(settings.repository))}) is not the repository the retained bucket recorded for this stack (${escapeForDisplay(record.repository)}). Nothing in the branch can change that record`,
    );
  }
  // In the clone (the engine), the clone must still be the tip of the branch on the recorded remote.
  const commit = inClone ? ctx.checkoutForApply(record.remote, settings.branch).commit : undefined;
  return { settings, store, commit, record };
}

/**
 * Runs the apply: the part that talks to the person. It checks the account, the store and the
 * record of the repository, makes a fresh clone of the recorded remote at the tip of the branch,
 * installs from the frozen lockfile there, and runs the engine from that clone in a fresh process
 * (`ctx.runEngine`, which runs `runApplyEngine` there). The checkout's guard half, `vp` and `node_modules` are trusted; its state is not used.
 * Resolves the exit code; a Stop or Usage thrown here is the caller's to print.
 */
export async function runApply(argv, ctx) {
  parseApplyArguments(argv);
  const { settings, record } = await preflight(ctx, { inClone: false });
  return launchInClone(ctx, { command: "apply", args: argv, settings, record });
}

/**
 * The engine half, run from the clone: plan, compare with the code, take the lock, confirm,
 * export, apply, re-plan. It reads nothing from the process that started it except the plan code,
 * the destroy flag and the stage. Every typed confirmation comes back through `ctx.ask`. It is not
 * authenticated: any process that opens the channel could drive it, and the design note says so.
 */
export async function runApplyEngine({ code: given, allowDestroy, stage }, ctx) {
  if (stage !== STAGE) throw new Stop(`this apply is for the ${STAGE} stage only`);
  const { settings, store, commit } = await preflight(ctx, { inClone: true });
  const inputs = await ctx.inputs();
  if (inputs.reasons.length > 0)
    throw new Stop(`the stack cannot be planned yet: ${inputs.reasons.join("; ")}`);

  ctx.out(`infra:apply stack ${escapeForDisplay(settings.stack)}  stage ${STAGE}`);
  ctx.out(`commit      ${commit}  (origin/${settings.branch})`);
  ctx.out(`account     ${settings.accountId}`);

  // Signals: the first SIGINT, SIGTERM or SIGHUP starts an orderly stop (the lock is released in the
  // `finally` below). A repeat of SIGTERM or SIGHUP while that runs is ignored, because a closing
  // terminal or a shutdown sends one to every process and the parent passes it on again. Only a
  // second SIGINT (Ctrl-C twice) leaves at once. The handlers stay until the release is done.
  const controller = new AbortController();
  let interrupts = 0;
  const onSignal = (name) => () => {
    if (name === "SIGINT") interrupts += 1;
    if (interrupts > 1) {
      // Leaving at once: say which lock stays, before the process goes.
      if (lock !== undefined)
        ctx.err(
          `NOTE: leaving now; the lock ${lock.lockId} is still held. After checking no apply is running: vp run infra:unlock -- ${lock.lockId}${stackFlagFor(settings)} (a lock whose heartbeat stopped is stale after 120 seconds)`,
        );
      ctx.exitNow(130);
    } else controller.abort();
  };
  const handlers = [
    ["SIGINT", onSignal("SIGINT")],
    ["SIGTERM", onSignal("SIGTERM")],
    // A closed terminal: the same as Ctrl-C, so the lock is released in the `finally` below.
    ["SIGHUP", onSignal("SIGHUP")],
  ];
  for (const [name, handler] of handlers) ctx.signals.on(name, handler);
  // The message of anything thrown, without ever throwing itself (a getter can).
  const describe = (error, { withName = false } = {}) => {
    try {
      if (!(error instanceof Error)) return "an error";
      const text = withName ? `${error.name}: ${error.message}` : String(error.message);
      return escapeForDisplay(text);
    } catch {
      return "an error";
    }
  };
  // `instanceof` can throw on a hostile object (a proxy, a getter on the prototype): never outside a guard.
  const isStop = (candidate) => {
    try {
      return candidate instanceof Stop;
    } catch {
      return false;
    }
  };
  // A failure while cleaning up is said and never thrown (see the `finally` below). The prefix
  // follows the outcome: INCOMPLETE means exit 5 and nothing else. Before the apply (exit 3) and after
  // a confirmed apply (exit 0) it is a NOTE; when the outcome is already 5 it stays INCOMPLETE.
  let doneOutcome = false;
  const reportCleanupFailure = (error) => {
    try {
      const held =
        lock !== undefined
          ? `; the lock ${lock.lockId} may still be held. After checking no apply is running: vp run infra:unlock -- ${lock.lockId}${stackFlagFor(settings)}`
          : "";
      if (phase === "before" || doneOutcome)
        ctx.err(`NOTE: cleaning up failed (${describe(error)})${held}`);
      else
        ctx.err(
          `INCOMPLETE: cleaning up failed (${describe(error)})${held}. Check with vp run infra:drift before anything else`,
        );
    } catch {
      // Nothing more can be said.
    }
  };

  let lockLost = false;
  let lock;
  let phase = "before";
  let exit = EXIT.done;
  let handle;
  let replanHandle;
  try {
    const taken = await acquireLock({
      bucket: ctx.bucket,
      stack: settings.stack,
      stage: STAGE,
      commit,
      code: given,
      host: ctx.host,
      user: ctx.user,
      pid: ctx.pid,
      clock: ctx.clock,
      timers: ctx.timers,
      onLost: () => {
        lockLost = true;
        controller.abort();
      },
    });
    if (!taken.held) {
      const stale = taken.other?.stale === true && typeof taken.other.holder?.lockId === "string";
      throw new Stop(
        stale
          ? `${taken.reason}. A person decides: after checking that holder has stopped, run vp run infra:unlock -- ${escapeForDisplay(taken.other.holder.lockId)}${stackFlagFor(settings)}`
          : taken.reason,
      );
    }
    lock = taken.lock;
    ctx.out(`lock        taken ${lock.lockId}`);
    const checkpoint = () => {
      if (lockLost || lock.isLost()) throw new Stop("the lock was lost, so nothing more is done");
      if (controller.signal.aborted) throw new Stop("interrupted; the lock is being released");
    };
    checkpoint();

    handle = await ctx.engine.plan({ stage: STAGE }).catch((error) => {
      throw new Stop(
        `could not plan: ${error instanceof Error ? escapeForDisplay(error.message) : "an error"}`,
      );
    });
    checkpoint();
    const wrongName = stackNameProblem(handle.stackPlan, settings.stack, settings.folder);
    if (wrongName) throw new Stop(wrongName);
    const wrongStore = stateStoreProblem(handle.stackSettings?.stateStore, settings.stateStore);
    if (wrongStore) throw new Stop(wrongStore);
    let document;
    try {
      document = planDocument(handle.stackPlan);
    } catch (error) {
      if (error instanceof NotHashable)
        throw new Stop(
          `the plan cannot be hashed (${escapeForDisplay(error.message)}), so no code can match it`,
        );
      throw error;
    }
    const unadoptable = adoptionProblem({
      document,
      stack: settings.stack,
      adoptWorker: handle.stackSettings?.adoptWorker,
    });
    if (unadoptable) throw new Stop(unadoptable);
    const unneeded = adoptionNote({ document, adoptWorker: handle.stackSettings?.adoptWorker });
    if (unneeded) ctx.out(unneeded);
    const fresh = planCode({
      stack: settings.stack,
      stage: STAGE,
      folder: settings.folder,
      commit,
      account: settings.accountId,
      stateStore: stateStoreHash(settings.stateStore),
      tools: {
        alchemy: settings.tools.installed.alchemy,
        cloudflare: settings.tools.installed.cloudflare,
      },
      plan: document,
    });
    if (fresh !== given) {
      for (const line of planBody(document)) ctx.out(line);
      ctx.out(`fresh plan code ${fresh}`);
      throw new Stop(
        `the plan changed since you reviewed it (it is ${fresh} now, you gave ${given}). Run vp run infra:plan again and read the new plan`,
      );
    }
    ctx.out(`plan code   ${given} matches`);

    const destroys = countDestroys(document) + (document.destroy === true ? 1 : 0);
    if (destroys > 0 && !allowDestroy) {
      for (const line of destroyLines(document)) ctx.out(line);
      throw new Stop(
        `this plan destroys ${destroys} thing${destroys === 1 ? "" : "s"} (listed above). Run it again with --allow-destroy only if that is what you mean`,
      );
    }
    if (destroys === 0 && allowDestroy)
      throw new Stop(
        "--allow-destroy was given but the plan destroys nothing; run it without the flag",
      );

    const summary = summarizeDocument(document);
    if (changes(summary) === 0) {
      const released = await lock.release();
      lock = undefined;
      if (!released.released) {
        ctx.err(`INCOMPLETE: nothing to apply, but the lock was not released: ${released.reason}`);
        return EXIT.incomplete;
      }
      ctx.out("lock        released");
      ctx.out("DONE: nothing to apply");
      return EXIT.done;
    }

    for (const line of planBody(document)) ctx.out(line);
    await reviewMigrations({ ctx, document, controller, checkpoint });
    const answer = await ctx
      .ask(`\nType the stage name (${STAGE}) to apply this plan, anything else to stop: `, {
        signal: controller.signal,
      })
      .catch(() => undefined);
    checkpoint();
    if (answer !== STAGE) throw new Stop("the stage name was not typed, so nothing was applied");

    // The export, then the token the engine needs (issued now, so it cannot be old).
    const takenAt = new Date(ctx.clock());
    const state = await ctx.engine.readState(handle).catch(() => {
      throw new Stop(
        "the current state could not be read, so it could not be exported; nothing was applied",
      );
    });
    const exported = await writeStateExport({
      bucket: ctx.bucket,
      bucketName: store.bucketName,
      document: exportDocument({
        stack: settings.stack,
        stage: STAGE,
        commit,
        code: given,
        takenAt,
        rows: state.rows,
        output: state.output,
      }),
      key: exportKeyFor({ stack: settings.stack, stage: STAGE, code: given, commit, takenAt }),
    });
    ctx.out(`export      ${exported.key}`);
    checkpoint();
    const storeChecked = await ctx.confirmStore().catch((error) => {
      throw new Stop(
        error instanceof Error
          ? escapeForDisplay(error.message)
          : "the state store could not be confirmed current",
      );
    });
    checkpoint();

    // The parent must know, and say so, before anything changes: if it cannot be told (the channel
    // is closed, the send fails, no reply, no way to send) nothing is applied.
    try {
      await ctx.applying();
    } catch (error) {
      throw new Stop(
        `the parent process could not be told the apply is starting (${error instanceof Error ? escapeForDisplay(error.message) : "an error"}), so nothing was applied`,
      );
    }
    // A Ctrl-C, SIGTERM, SIGHUP or lost lock during the wait is a stop like any before the apply:
    // exit 3, nothing applied. From the next line the engine never exits 3 again.
    checkpoint();
    phase = "apply";
    try {
      await ctx.engine.apply(handle, { signal: controller.signal, storeChecked });
    } catch (error) {
      if (lockLost) {
        ctx.err(
          "INCOMPLETE: the lock was lost; the apply was interrupted. Wait for any other holder to finish, then run vp run infra:drift and plan again",
        );
        lock = undefined;
        return EXIT.incomplete;
      }
      ctx.err(
        `INCOMPLETE: the apply ${controller.signal.aborted ? "was interrupted" : "failed"} after the export ${exported.key}${error instanceof Error && !controller.signal.aborted ? ` (${escapeForDisplay(error.message)})` : ""}. Next: vp run infra:drift, then vp run infra:plan for a new code`,
      );
      exit = EXIT.incomplete;
      return exit;
    } finally {
      const closing = handle;
      handle = undefined;
      await closing.close?.();
    }
    if (lockLost) {
      ctx.err(
        "INCOMPLETE: the lock was lost; the apply finished but cannot be confirmed. Run vp run infra:drift and plan again",
      );
      lock = undefined;
      return EXIT.incomplete;
    }
    ctx.out("apply       done");

    phase = "replan";
    try {
      replanHandle = await ctx.engine.plan({ stage: STAGE });
      const after = planDocument(replanHandle.stackPlan);
      const left = summarizeDocument(after);
      if (changes(left) > 0) {
        for (const line of rowLines(
          after,
          new Set(["create", "update", "adopted", "replace", "delete", "orphaned", "run"]),
        ))
          ctx.out(line);
        ctx.err(
          "INCOMPLETE: applied, but the re-plan is not empty (listed above). Nothing is retried; run vp run infra:drift and read it",
        );
        return EXIT.incomplete;
      }
    } catch (error) {
      ctx.err(
        `INCOMPLETE: applied, could not confirm (${error instanceof Error ? escapeForDisplay(error.message) : "an error"}). Run vp run infra:drift`,
      );
      return EXIT.incomplete;
    } finally {
      const closing = replanHandle;
      replanHandle = undefined;
      await closing?.close?.();
    }
    ctx.out("re-plan     empty");

    const released = await lock.release();
    if (!released.released) {
      lock = undefined;
      ctx.err(
        `INCOMPLETE: applied and confirmed, but the lock was not released (${released.reason}). After checking no apply is running: vp run infra:unlock -- ${taken.lock.lockId}${stackFlagFor(settings)}`,
      );
      return EXIT.incomplete;
    }
    lock = undefined;
    ctx.out("lock        released");
    ctx.out(`DONE: applied ${given} at ${commit}`);
    doneOutcome = true;
    return EXIT.done;
  } catch (error) {
    // Before the apply began an unexpected error is the caller's (main words it as a stop).
    if (!isStop(error) && phase === "before") throw error;
    // Once the apply began nothing may reject: any failure in the report itself (a stream that is
    // gone, a message that cannot be read) still ends as exit 5.
    try {
      if (!isStop(error)) {
        ctx.err(
          `INCOMPLETE: an unexpected error after the apply began (${describe(error, { withName: true })}). Check with vp run infra:drift before anything else`,
        );
        return EXIT.incomplete;
      }
      ctx.err(`STOP: ${error.message}`);
      return phase === "before" ? error.exit : EXIT.incomplete;
    } catch (inner) {
      if (phase === "before") throw inner;
      try {
        ctx.err(
          "INCOMPLETE: an error after the apply began could not be reported. Check with vp run infra:drift before anything else",
        );
      } catch {
        // Nothing more can be said.
      }
      return EXIT.incomplete;
    }
  } finally {
    // Nothing in here may throw: a throw in a `finally` replaces the outcome, and after the apply began
    // that would let a rejection reach main() and be worded as a stop before anything was applied.
    // Each step has its own catch, so a failing close can never skip the lock release or the
    // removal of the signal handlers, and any failure is said, naming the lock, and changes nothing else.
    try {
      const open = [handle, replanHandle];
      handle = undefined;
      replanHandle = undefined;
      for (const item of open) {
        try {
          await item?.close?.();
        } catch {
          // The Alchemy scope failed to close; the lock release below still has to run.
        }
      }
      if (lock !== undefined) {
        lock.stop();
        if (!lockLost) {
          const released = await lock.release().catch((error) => ({
            released: false,
            reason: error instanceof Error ? escapeForDisplay(error.message) : "an error",
          }));
          if (!released.released) {
            ctx.err(
              `NOTE: the lock ${lock.lockId} was not released (${released.reason}). After checking no apply is running: vp run infra:unlock -- ${lock.lockId}${stackFlagFor(settings)}`,
            );
          } else {
            ctx.out("lock        released");
          }
        }
      }
    } catch (error) {
      reportCleanupFailure(error);
    }
    // Only now, after the release, do the signals go back to their defaults.
    for (const [name, handler] of handlers) {
      try {
        ctx.signals.off(name, handler);
      } catch (error) {
        reportCleanupFailure(error);
      }
    }
  }
}

/**
 * A migration that drops, renames or mass-changes data is shown and needs its own typed "yes", but
 * only when this plan changes a D1 database (the migrations are applied as part of the database).
 * Every file in the stack folder's migrations/ is read: a file applied long ago still shows, and
 * the question is asked each time a plan touches a database while such a statement is in the folder.
 */
async function reviewMigrations({ ctx, document, controller, checkpoint }) {
  const d1Type = await (ctx.d1Type ?? providerD1Type)();
  const touchesDatabase = document.resources.some(
    (row) => row.type === d1Type && !["noop", "delete", "orphaned"].includes(row.action),
  );
  if (!touchesDatabase) return;
  const flagged = [];
  for (const file of await ctx.migrations()) {
    for (const found of flaggedStatements(file.sql)) flagged.push({ file: file.name, ...found });
  }
  if (flagged.length === 0) return;
  ctx.out("");
  ctx.out(
    `migrations  ${flagged.length} statement${flagged.length === 1 ? "" : "s"} drop, rename or change data:`,
  );
  for (const item of flagged) {
    ctx.out(
      `  ${escapeForDisplay(item.file)}: ${item.reason}: ${escapeForDisplay(item.statement)}`,
    );
  }
  const answer = await ctx
    .ask("\nType yes to apply these migrations with the plan, anything else to stop: ", {
      signal: controller.signal,
    })
    .catch(() => undefined);
  checkpoint();
  if (answer !== "yes")
    throw new Stop("the destructive migrations were not confirmed, so nothing was applied");
}
