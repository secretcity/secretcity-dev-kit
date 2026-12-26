// `vp run infra:plan` and `vp run infra:drift`: read-only. Neither takes the lock, writes to the
// account, the state store, the bucket or the repository. docs/design/guarded-apply.md has the
// frozen output shape and exit codes.
//
// Both are functions of a context `ctx` (infra.mjs builds the real one; the tests build fakes):
//
//   ctx.out(line), ctx.err(line)
//   ctx.settings()        -> { stack, stateStore, pinnedAccount, accountId, tools: { installed, catalog } } (throws Stop)
//   ctx.checkout()        -> { commit, label, dirty, untracked }
//   ctx.storeCheck()      -> the result of checkStateStore
//   ctx.inputs()          -> { reasons: string[] } the account facts the stack needs (login method, workers.dev name)
//   ctx.engine            -> { plan({ stage }) -> handle, scanDrift({ stage }) -> scan, readState(handle) }
//   ctx.readLock(stage)   -> the result of readLock
import { planCode, planDocument, NotHashable } from "./plan-code.mjs";
import {
  EXIT,
  Stop,
  accountProblem,
  escapeForDisplay,
  namesProblem,
  parsePlanArguments,
  previewOwnerProblem,
  toolProblem,
} from "./infra-guard.mjs";
import { adoptionHeadline, adoptionNote, adoptionProblem } from "./infra-adopt.mjs";
import { describeHolder } from "./infra-lock.mjs";
import { launchInClone } from "./infra-clone.mjs";
import { baselineCheckRefusal } from "./state-store.mjs";
import {
  stackFlagFor,
  stackNameProblem,
  stateBackendProblem,
  stateStoreProblem,
} from "./infra-stacks.mjs";

const DESTROYING = new Set(["delete", "orphaned", "replace"]);

/** The state store as the plan text and the hash input name it. */
export function stateStoreLabel(stateStore) {
  if (stateStore.backend === "local") return "local";
  return `cloudflare ${stateStore.workerName}${stateStore.domain ? ` on ${stateStore.domain}` : ""}`;
}

/** The hash input's `stateStore` field. */
export function stateStoreHash(stateStore) {
  return stateStore.backend === "local"
    ? { backend: "local" }
    : {
        backend: "cloudflare",
        workerName: stateStore.workerName,
        ...(stateStore.domain ? { domain: stateStore.domain } : {}),
      };
}

const MARKERS = {
  $redacted: "(redacted)",
  $afterApply: "(known after apply)",
  $computed: "(computed)",
  $undefined: "(undefined)",
};

/** One value as a person reads it: JSON, with control, format and non-ASCII characters escaped. */
export function displayValue(value) {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] in MARKERS) return MARKERS[keys[0]];
  }
  return escapeForDisplay(JSON.stringify(value));
}

/** Leaf paths of a JSON value: `a.b[0]` -> leaf. */
function leaves(value, path = "", into = new Map()) {
  if (value !== null && typeof value === "object") {
    const marker =
      !Array.isArray(value) && Object.keys(value).length === 1 && Object.keys(value)[0] in MARKERS;
    if (!marker) {
      const entries = Array.isArray(value)
        ? value.map((item, index) => [`${path}[${index}]`, item])
        : Object.keys(value)
            .sort()
            .map((key) => [path === "" ? key : `${path}.${key}`, value[key]]);
      if (entries.length === 0) into.set(path === "" ? "(all)" : path, value);
      for (const [childPath, child] of entries) leaves(child, childPath, into);
      return into;
    }
  }
  into.set(path === "" ? "(all)" : path, value);
  return into;
}

/** The property lines under one row. A change shows `old -> new`; a create shows the value. */
export function propertyLines(row) {
  if (row.action === "create" && row.props !== undefined) {
    return [...leaves(row.props)].map(
      ([path, value]) => `    ${escapeForDisplay(path)}: ${displayValue(value)}`,
    );
  }
  if (
    (row.action === "update" || row.action === "adopted" || row.action === "replace") &&
    row.props !== undefined
  ) {
    const before = leaves(row.prior?.props ?? {});
    const after = leaves(row.props);
    const out = [];
    for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
      const was = before.has(path) ? displayValue(before.get(path)) : "(not set)";
      const now = after.has(path) ? displayValue(after.get(path)) : "(removed)";
      if (was !== now) out.push(`    ${escapeForDisplay(path)}: ${was} -> ${now}`);
    }
    return out;
  }
  return [];
}

const MARK = {
  create: "+ create  ",
  update: "~ update  ",
  adopted: "~ adopt   ",
  replace: "± replace ",
  delete: "- delete  ",
  orphaned: "- delete  ",
  noop: "= noop    ",
};

/** The rows of a plan document as printed lines. `only` limits them to some actions. */
export function rowLines(document, only) {
  const lines = [];
  for (const row of document.resources) {
    if (only && !only.has(row.action)) continue;
    const note =
      row.action === "replace"
        ? "  (deletes the old one)"
        : row.action === "orphaned"
          ? "  (no longer declared)"
          : row.action === "adopted"
            ? "  (takes over an existing resource)"
            : "";
    lines.push(
      `${MARK[row.action] ?? `? ${row.action}`} ${escapeForDisplay(row.fqn)}  ${escapeForDisplay(row.type)}${note}`,
    );
    lines.push(...propertyLines(row));
  }
  for (const action of document.actions) {
    if (only && !only.has(action.action)) continue;
    lines.push(
      `λ ${action.action === "run" ? "run     " : action.action}  ${escapeForDisplay(action.fqn)}  ${escapeForDisplay(action.type)}`,
    );
  }
  return lines;
}

/** Counts by action, for the summary line and the JSON. */
export function summarizeDocument(document) {
  const summary = {
    create: 0,
    update: 0,
    adopted: 0,
    replace: 0,
    delete: 0,
    orphaned: 0,
    run: 0,
    noop: 0,
  };
  for (const row of document.resources) summary[row.action] += 1;
  for (const action of document.actions) {
    if (action.action === "run") summary.run += 1;
    else if (action.action === "delete") summary.delete += 1;
    else summary.noop += 1;
  }
  return summary;
}

/** How many rows destroy something: delete, orphaned or replace, in resources, plus action deletions. */
export function countDestroys(document) {
  return (
    document.resources.filter((row) => DESTROYING.has(row.action)).length +
    document.actions.filter((action) => action.action === "delete").length
  );
}

/** The destroys alone, as lines, so a refusal can show exactly what goes. */
export function destroyLines(document) {
  return rowLines(document, DESTROYING);
}

/** The text of the plan body (from the blank line after the header to the `destroys` line). */
export function planBody(document) {
  const summary = summarizeDocument(document);
  const destroys = countDestroys(document);
  const lines = rowLines(document);
  return [
    ...adoptionHeadline(document),
    ...lines,
    ...(lines.length > 0 ? [""] : []),
    `summary     create ${summary.create}, update ${summary.update + summary.adopted}, replace ${summary.replace}, delete ${summary.delete + summary.orphaned}, run ${summary.run}, unchanged ${summary.noop}`,
    `destroys    ${destroys === 0 && document.destroy !== true ? "no" : `yes (${destroys}): apply needs --allow-destroy`}`,
  ];
}

/** Stops with exit 3 when the credentials or manifest are not usable. */
function loadSettingsOrStop(ctx) {
  // A shell that carries BASELINE_CHECK_* is a checker's: no plan is made in it (as for `deploy`).
  const leftover = baselineCheckRefusal(ctx.env ?? {});
  if (leftover !== "") throw new Stop(leftover);
  const settings = ctx.settings();
  // Both the trusted parent and the fetched engine must check the reference
  // account. A different account must never get to choose the clone source.
  if (settings.stackKey === "reference") {
    const pin = accountProblem({
      stackKey: settings.stackKey,
      pinned: settings.pinnedAccount,
      fromEnvironment: settings.accountId,
    });
    if (pin) throw new Stop(pin);
  }
  const problem = namesProblem({ stack: settings.stack, stateStore: settings.stateStore });
  if (problem) throw new Stop(problem);
  // Plan, drift and their parent all read the settings that run; local state cannot be planned from a clone.
  const backend = stateBackendProblem(settings.stateStore);
  if (backend) throw new Stop(backend);
  const tools = toolProblem(settings.tools);
  if (tools) throw new Stop(tools);
  return settings;
}

/**
 * `infra:plan` and `infra:drift` as the person runs them: check the arguments, the settings and the
 * recorded repository, then run the command from a fresh clone of that repository (`plan-engine` or
 * `drift-engine`), so the plan describes the branch tip and not whatever the checkout holds.
 */
export async function runPlanFromClone(argv, ctx, command = "plan") {
  parsePlanArguments(argv);
  const preview = previewOwnerProblem(ctx.env);
  if (preview) throw new Stop(preview);
  const settings = loadSettingsOrStop(ctx);
  const record = await ctx.recordedRepository();
  return launchInClone(ctx, { command, args: argv, settings, record });
}

/** Runs `infra:plan` from the clone. Resolves the exit code. */
export async function runPlan(argv, ctx) {
  const { stage, json } = parsePlanArguments(argv);
  const preview = previewOwnerProblem(ctx.env);
  if (preview) throw new Stop(preview);
  const settings = loadSettingsOrStop(ctx);
  const checkout = ctx.checkout();
  const reasons = [];
  if (settings.stackKey !== "reference") {
    const pin = accountProblem({
      pinned: settings.pinnedAccount,
      fromEnvironment: settings.accountId,
    });
    if (pin) reasons.push(pin);
  }

  const store = await ctx.storeCheck();
  if (store.store !== "current") {
    throw new Stop(
      `the state store is ${store.store}${store.reason ? ` (${store.reason})` : ""}. A person runs vp run state:bootstrap; a plan never creates or upgrades it`,
    );
  }
  if (store.bucket === "public") {
    throw new Stop(
      `the export bucket ${store.bucketName} is reachable from the internet and holds decrypted state; turn public access off first (docs/state.md)`,
    );
  }
  if (store.bucket !== "present") {
    reasons.push(
      `the retained export bucket ${store.bucketName} is ${store.bucket}; run vp run state:bootstrap first, because every apply exports state to it`,
    );
  }

  const inputs = await ctx.inputs();
  reasons.push(...inputs.reasons);

  const header = [
    `infra:plan  stack ${escapeForDisplay(settings.stack)}  stage ${stage}`,
    `commit      ${checkout.commit}  (${checkout.label})`,
    `account     ${escapeForDisplay(settings.accountId)}`,
    `state store ${escapeForDisplay(stateStoreLabel(settings.stateStore))}`,
  ];
  const note = [];
  const lock = await ctx.readLock(stage).catch(() => ({ error: "unreadable" }));
  if (lock.exists)
    note.push(
      `note        an apply is in progress, this plan may be stale: ${describeHolder(lock)}`,
    );

  let document = null;
  let code = null;
  let body = [];
  if (inputs.reasons.length === 0) {
    const handle = await ctx.engine.plan({ stage }).catch((error) => {
      throw new Stop(
        `could not plan: ${error instanceof Error ? escapeForDisplay(error.message) : "an error"}`,
      );
    });
    const wrongName = stackNameProblem(handle.stackPlan, settings.stack, settings.folder);
    const wrongStore = stateStoreProblem(handle.stackSettings?.stateStore, settings.stateStore);
    if (wrongName || wrongStore) {
      await handle.close?.();
      throw new Stop(wrongName ?? wrongStore);
    }
    try {
      try {
        document = planDocument(handle.stackPlan);
      } catch (error) {
        if (!(error instanceof NotHashable)) throw error;
        reasons.push(`the plan cannot be hashed: ${escapeForDisplay(error.message)}`);
      }
    } finally {
      await handle.close?.();
    }
    if (document) {
      const unadoptable = adoptionProblem({
        document,
        stack: settings.stack,
        adoptWorker: handle.stackSettings?.adoptWorker,
      });
      if (unadoptable) throw new Stop(unadoptable);
      const unneeded = adoptionNote({ document, adoptWorker: handle.stackSettings?.adoptWorker });
      if (unneeded) note.push(unneeded);
      body = planBody(document);
      if (reasons.length === 0) {
        code = planCode({
          stack: settings.stack,
          stage,
          folder: settings.folder,
          commit: checkout.commit,
          account: settings.accountId,
          stateStore: stateStoreHash(settings.stateStore),
          tools: {
            alchemy: settings.tools.installed.alchemy,
            cloudflare: settings.tools.installed.cloudflare,
          },
          plan: document,
        });
      }
    }
  }

  if (json) {
    ctx.out(
      JSON.stringify({
        v: 1,
        stack: settings.stack,
        stage,
        commit: checkout.commit,
        account: settings.accountId,
        code,
        noCodeReason: code === null ? reasons.join("; ") || null : null,
        summary: document
          ? summarizeDocument(document)
          : {
              create: 0,
              update: 0,
              adopted: 0,
              replace: 0,
              delete: 0,
              orphaned: 0,
              run: 0,
              noop: 0,
            },
        destroys: document ? countDestroys(document) : 0,
        plan: document,
      }),
    );
    return EXIT.done;
  }
  for (const line of [...header, ...note, ""]) ctx.out(line);
  for (const line of body) ctx.out(line);
  if (body.length > 0) ctx.out("");
  if (code === null) {
    ctx.out(`NO PLAN CODE: ${reasons.map(escapeForDisplay).join("; ")}`);
  } else {
    ctx.out(`PLAN CODE: ${code}`);
    ctx.out(
      `apply it:   vp run infra:apply ${countDestroys(document) > 0 || stackFlagFor(settings) !== "" ? "-- " : ""}${code}${countDestroys(document) > 0 ? " --allow-destroy" : ""}${stackFlagFor(settings)}`,
    );
  }
  return EXIT.done;
}

/** Runs `infra:drift`. Resolves the exit code: 0 in sync, 4 drift. Anything unreadable stops with 3. */
export async function runDrift(argv, ctx) {
  const { stage } = parsePlanArguments(argv);
  const preview = previewOwnerProblem(ctx.env);
  if (preview) throw new Stop(preview);
  const settings = loadSettingsOrStop(ctx);
  const checkout = ctx.checkout();
  const store = await ctx.storeCheck();
  if (store.store !== "current") {
    throw new Stop(
      `the state store is ${store.store}${store.reason ? ` (${store.reason})` : ""}. A drift check never creates or upgrades it`,
    );
  }
  const inputs = await ctx.inputs();
  if (inputs.reasons.length > 0)
    throw new Stop(`cannot plan to compare: ${inputs.reasons.join("; ")}`);
  const lock = await ctx.readLock(stage).catch(() => ({ error: "unreadable" }));

  const handle = await ctx.engine.plan({ stage }).catch((error) => {
    throw new Stop(
      `could not plan: ${error instanceof Error ? escapeForDisplay(error.message) : "an error"}`,
    );
  });
  const wrongStore = stateStoreProblem(handle.stackSettings?.stateStore, settings.stateStore);
  if (wrongStore) {
    await handle.close?.();
    throw new Stop(wrongStore);
  }
  let document;
  let state;
  try {
    document = planDocument(handle.stackPlan);
    state = await ctx.engine.readState(handle);
  } catch (error) {
    if (error instanceof NotHashable)
      throw new Stop(`the plan cannot be read: ${escapeForDisplay(error.message)}`);
    throw new Stop(
      `could not read the state: ${error instanceof Error ? escapeForDisplay(error.message) : "an error"}`,
    );
  } finally {
    await handle.close?.();
  }
  const scan = await ctx.engine.scanDrift({ stage }).catch((error) => {
    throw new Stop(
      `could not scan for drift: ${error instanceof Error ? escapeForDisplay(error.message) : "an error"}`,
    );
  });

  const unstable = state.rows.filter(
    (row) => row.status !== undefined && row.status !== "created" && row.status !== "updated",
  );
  const drifted = scan.resources.filter((resource) => resource.status === "drifted");
  const missing = scan.resources.filter((resource) => resource.status === "missing");
  const summary = summarizeDocument(document);
  const pending =
    summary.create +
    summary.update +
    summary.adopted +
    summary.replace +
    summary.delete +
    summary.orphaned +
    summary.run;

  for (const resource of scan.resources) {
    const word =
      resource.status === "in-sync"
        ? "in sync"
        : resource.status === "skipped"
          ? `not checked: ${resource.reason ?? "no reason given"}`
          : resource.status;
    ctx.out(`${escapeForDisplay(resource.fqn)}  ${escapeForDisplay(word)}`);
  }
  for (const row of unstable)
    ctx.out(`${escapeForDisplay(row.fqn)}  unstable: ${escapeForDisplay(row.status)}`);
  for (const line of rowLines(
    document,
    new Set(["create", "update", "adopted", "replace", "delete", "orphaned", "run"]),
  ))
    ctx.out(line);
  const applying = lock.exists === true;
  if (pending + drifted.length + missing.length + unstable.length === 0 && !applying) {
    ctx.out("IN SYNC");
    return EXIT.done;
  }
  ctx.out(
    `DRIFT: ${pending} pending, ${drifted.length} drifted, ${missing.length} missing, ${unstable.length} unstable${applying ? `, apply in progress (${describeHolder(lock)})` : ""}`,
  );
  return EXIT.drift;
}
