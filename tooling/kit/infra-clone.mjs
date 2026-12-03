// The first half of every guarded production command: make a fresh clone of the recorded remote at
// the fetched branch tip in a new temporary folder, install from the frozen lockfile there, confirm
// the clone is still the tip, and run the second half (the engine) from the clone, in its own
// process. The folder is removed afterwards, on success and on every failure.
//
// The person's checkout supplies the plan code, the typed answers and the credentials from `.env`.
// Its guard half, its `vp` and its `node_modules` are trusted (they start this); its state is not
// used. docs/design/guarded-apply.md ("A fresh clone", "Trusted, stated honestly") says why.
import { join } from "node:path";
import { Stop } from "./infra-guard.mjs";
import { stateBackendProblem } from "./infra-stacks.mjs";

/**
 * Runs `command` (`plan`, `drift` or `apply`) in a fresh clone. Resolves the exit code.
 *
 * `settings` and `record` come from the caller's own checks (the record names the remote and the
 * repository); `args` are the command's arguments, passed on untouched. The ports on `ctx` are:
 * `remoteProblem`, `tempFolder`, `cloneRemote`, `checkoutNote`, `hasEntry`, `installFrozen`,
 * `confirmClone`, `runEngine` and `removeFolder`.
 */
export async function launchInClone(ctx, { command, args, settings, record, extra = {} }) {
  const backend = stateBackendProblem(settings.stateStore);
  if (backend) throw new Stop(backend);
  if (record?.problem || !record?.remote) {
    throw new Stop(
      record?.problem ??
        "the retained bucket has no record of which repository this stack belongs to. Run vp run state:bootstrap, which records it",
    );
  }
  if (record.repository !== settings.repository) {
    throw new Stop(
      `service.yaml repository (${String(settings.repository)}) is not the repository the retained bucket recorded for this stack. Nothing in the branch can change that record`,
    );
  }
  const refused = ctx.remoteProblem(record.remote);
  if (refused) throw new Stop(refused);

  const folder = ctx.tempFolder();
  // From here until the engine starts, a signal removes the folder and then leaves. The engine's own
  // runner takes over the signals while it runs (it passes SIGTERM on and ignores Ctrl-C), and the
  // `finally` below removes the folder when it ends.
  const interrupted = (name) => () => {
    ctx.removeFolder(folder);
    ctx.err(
      `STOP: ${name} while the clone was being made; the clone was removed and nothing was applied`,
    );
    ctx.exitNow(3);
  };
  const handlers = ["SIGINT", "SIGTERM", "SIGHUP"].map((name) => [name, interrupted(name)]);
  for (const [name, handler] of handlers) ctx.signals.on(name, handler);
  const releaseSignals = () => {
    for (const [name, handler] of handlers) ctx.signals.off(name, handler);
  };
  try {
    const { commit } = ctx.cloneRemote({ remote: record.remote, branch: settings.branch, folder });
    const note = ctx.checkoutNote({ commit, branch: settings.branch });
    if (note) ctx.err(`NOTE: ${note}`);
    if (!ctx.hasEntry(join(folder, "tooling", "kit", "infra.mjs"))) {
      throw new Stop(
        `${settings.branch} of the recorded repository has no tooling/kit/infra.mjs, so there is no guard to run from it. Merge the guarded production path into ${settings.branch} first`,
      );
    }
    if (!(await ctx.installFrozen(folder))) {
      throw new Stop(
        `vp install --frozen-lockfile failed in the clone of ${settings.branch}, so its node_modules cannot be made to match its lockfile`,
      );
    }
    ctx.confirmClone({ folder, remote: record.remote, branch: settings.branch, commit });
    releaseSignals();
    return await ctx.runEngine({
      folder,
      engineCommand: `${command}-engine`,
      stackKey: settings.stackKey,
      start: { args, commit, remote: record.remote, ...extra },
    });
  } finally {
    releaseSignals();
    ctx.removeFolder(folder);
  }
}
