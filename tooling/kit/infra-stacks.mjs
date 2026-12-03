// The stacks the guarded commands may touch. The list is code, fixed here: `--stack` picks one of
// these keys and nothing the checked-out branch holds (a file, a script, a setting) can add one.
//
//   app        the app's own stack in the repository root, applied only from origin/main
//   reference  the kit's public reference site in apps/reference, applied only from origin/release
//
// Each entry fixes the folder the stack file is in, the branch the checkout must be at, and (for
// the reference stack) the stack's name. The app stack's name is `service.yaml` `id`, as before.
// The folder and the name are in the plan code, so a code for one stack is refused for another.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { STATE_STORE_WORKER } from "./deploy-steps.mjs";
import { Usage } from "./infra-guard.mjs";

export const STACKS = Object.freeze({
  app: Object.freeze({
    key: "app",
    folder: ".",
    branch: "main",
    fixedName: undefined,
    access: true,
  }),
  reference: Object.freeze({
    key: "reference",
    folder: "apps/reference",
    branch: "release",
    fixedName: "secretcity-dev-kit-reference",
    // The reference site is public by decision: it has no Access application, so the Access
    // inputs (team domain, administrators, login method) are not asked of it.
    access: false,
  }),
});

export const STACK_KEYS = Object.freeze(Object.keys(STACKS));

/**
 * The keys this copy of the kit can use: the app always, and a stack in a folder only when its
 * stack file is there (a copy made from the kit has no `apps/reference`). `base` is the repository root.
 */
export function stackKeysFor(base) {
  return STACK_KEYS.filter(
    (key) =>
      STACKS[key].folder === "." || existsSync(join(base, STACKS[key].folder, "alchemy.run.ts")),
  );
}

/** The entry for a key, or a usage error that lists the keys this copy has. */
export function stackEntry(key, base) {
  const offered = base === undefined ? STACK_KEYS : stackKeysFor(base);
  if (typeof key !== "string" || !Object.hasOwn(STACKS, key) || !offered.includes(key)) {
    throw new Usage(`--stack must be one of: ${offered.join(", ")}`);
  }
  return STACKS[key];
}

/**
 * Takes `--stack <key>` out of the arguments (once, at most). Returns `{ stack, rest }` where
 * `stack` is the entry (the app when the flag is absent) and `rest` is every other argument.
 */
export function takeStackFlag(argv, base) {
  const rest = [];
  let key;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--stack") {
      if (key !== undefined) throw new Usage("--stack was given twice");
      key = argv[(index += 1)];
      if (key === undefined)
        throw new Usage(
          `--stack needs a value: one of ${(base === undefined ? STACK_KEYS : stackKeysFor(base)).join(", ")}`,
        );
    } else {
      rest.push(arg);
    }
  }
  return { stack: stackEntry(key ?? "app", base), rest };
}

/** ` --stack <key>` for a command line that must name a stack other than the app, else empty. */
export function stackFlagFor(entry) {
  const key = entry?.key ?? entry?.stackKey;
  return key && key !== "app" ? ` --stack ${key}` : "";
}

/**
 * The stack file names itself; that name must be the one the list (or service.yaml, for the app)
 * gave. A branch that renames the stack in its file is refused, because the name keys the state,
 * the lock, the exports and the plan code.
 */
export function stackNameProblem(planned, expectedName, folder) {
  const found = planned?.stack?.name;
  if (typeof found === "string" && found === expectedName) return undefined;
  return `the stack file in ${folder === "." ? "the repository root" : folder} names its stack ${typeof found === "string" ? JSON.stringify(found) : "nothing"}, not ${JSON.stringify(expectedName)}. Nothing was applied`;
}

/**
 * The stack file reports the state store settings it read when it began to load (`stackSettings`);
 * they must equal the ones this command hashed. A stack file that exports nothing is refused:
 * the comparison cannot be skipped by leaving the export out.
 */
export function stateStoreProblem(reported, expected) {
  if (reported === undefined || reported === null || typeof reported !== "object") {
    return "the stack file does not export `stackSettings` (the state store settings it read from service.yaml), so they cannot be compared with what this command checked. Add `export const stackSettings = { stackName, stateStore }` to the stack file, as the kit's alchemy.run.ts has it. Nothing was applied";
  }
  // The stack file keeps the raw `alchemy.stateStore` mapping; the command's settings have the
  // defaults filled in (backend cloudflare, the shared store's Worker name). Compare what they mean.
  const normal = (store) => {
    const backend =
      typeof store?.backend === "string" && store.backend !== "" ? store.backend : "cloudflare";
    const text = (key) =>
      typeof store?.[key] === "string" && store[key] !== "" ? store[key] : null;
    return JSON.stringify(
      backend === "local"
        ? [backend, null, null]
        : [backend, text("workerName") ?? STATE_STORE_WORKER, text("domain")],
    );
  };
  if (normal(reported) === normal(expected)) return undefined;
  return "the stack file read different state store settings from the ones this command checked (service.yaml alchemy.stateStore). Nothing was applied";
}

/**
 * `backend: local` keeps Alchemy's state in `.alchemy/` beside the checkout. The guarded commands run
 * in a temporary clone that is removed afterwards, and Alchemy 2.0.0-beta.85 has no setting for
 * where local state goes, so a local backend would plan from nothing and lose what an apply wrote.
 */
export function stateBackendProblem(stateStore) {
  if (stateStore?.backend !== "local") return undefined;
  return "service.yaml alchemy.stateStore.backend is local, which keeps state in .alchemy beside one checkout. The guarded plan and apply run in a temporary clone that is deleted afterwards, so that state would be lost. Use the account's shared store: remove the backend line, then run vp run state:bootstrap (docs/state.md)";
}
