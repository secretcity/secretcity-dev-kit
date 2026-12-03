// Adopting a 1.x app's Worker (docs/state.md, "An app deployed with a 1.x kit"). A Worker that `cf deploy`
// uploaded has no Alchemy tags, so Alchemy reads it as someone else's and the first 2.0 plan stops with
// `OwnedBySomeoneElse`. The way through is a person's, explicit choice, committed to service.yaml as
// `alchemy.adoptWorker: <id>`; alchemy.run.ts then lets only the Web Worker's own registration adopt.
//
// This file is the guard half. The engine never takes the global adopt switch (infra-engine.mjs). The
// plan and the apply both refuse (exit 3) unless the plan adopts nothing, or adopts exactly one
// `Cloudflare.Worker` named for the production stack id. They also refuse a plan that MAY adopt when it
// applies: a create or replace row carrying a deferred adoption (Alchemy decides those at apply time, so
// the plan cannot show them as adopted), and that includes an adoption that a replace then hides.
// What they do not see: a takeover Alchemy reports as plain "owned" (a provider with no ownership
// check, such as D1, adopts by name without any flag; that is the engine's own behaviour, not this
// choice). The plan code covers the commit, each node's action and its deferred adoption, so the apply
// makes the same choice.
import { escapeForDisplay } from "./infra-guard.mjs";

const WORKER_TYPE = "Cloudflare.Worker";

/** The rows a plan document adopts. */
export const adoptedRows = (document) =>
  (document?.resources ?? []).filter((row) => row.action === "adopted");

/** The rows the apply may adopt behind a create or replace (`deferredAdoption`), or after an adoption. */
export const deferredRows = (document) =>
  (document?.resources ?? []).filter((row) => row.deferredAdoption === true);

const describeRow = (row) => `${escapeForDisplay(row.type)} ${escapeForDisplay(row.fqn)}`;

/**
 * One refusal that lists every row at fault: the rows the apply may adopt behind a create or replace
 * (`deferred`) and every adopted row that is not the Worker (`strays`), so the person sees them all.
 */
const deferredProblem = (deferred, strays, stack) => {
  const listed = [
    ...deferred.map((row) => `${describeRow(row)} (${row.action}, may be adopted when applied)`),
    ...strays.map((row) => `${describeRow(row)} (adopted)`),
  ].join(", ");
  const worker = deferred.find((row) => row.type === WORKER_TYPE && row.props?.name === stack);
  const others = deferred.length + strays.length - (worker === undefined ? 0 : 1);
  return (
    `the plan may adopt something it must not: ${listed}. Alchemy decides a create or replace takeover only when it applies, so the plan cannot show it` +
    (worker !== undefined
      ? `. For the Worker: its inputs depend on something this plan creates or replaces. To follow exactly: plan and apply WITHOUT alchemy.adoptWorker; that apply makes the other changes and then stops at the Worker with OwnedBySomeoneElse, which is expected; then plan again with the field, and the plan shows ADOPTS Worker ${escapeForDisplay(stack)}. Or split the change that the Worker's inputs wait on into its own pull request, apply it first, and plan afterwards`
      : "") +
    (others > 0
      ? `. Only the one Worker named ${escapeForDisplay(stack)} may be adopted, as a plain "adopted" row. A resource in infra/app.ts must be declared with yield* before it goes into env, or it inherits the Worker's adopt setting`
      : "")
  );
};

/**
 * `""` when the plan adopts nothing, or adopts exactly one Worker named `stack` and the field names
 * `stack`; otherwise the reason the plan is refused.
 */
export function adoptionProblem({ document, stack, adoptWorker }) {
  const deferred = deferredRows(document);
  const rows = adoptedRows(document);
  if (deferred.length > 0) {
    return deferredProblem(
      deferred,
      rows.filter((row) => row.type !== WORKER_TYPE),
      stack,
    );
  }
  if (rows.length === 0) return "";
  const notWorkers = rows.filter((row) => row.type !== WORKER_TYPE);
  if (notWorkers.length > 0) {
    return `the plan adopts ${notWorkers.map(describeRow).join(", ")}; alchemy.adoptWorker covers only the one ${WORKER_TYPE} named ${escapeForDisplay(stack)}, so this adoption is refused whether or not the field is set`;
  }
  const listed = rows.map(describeRow).join(", ");
  if (adoptWorker === undefined || adoptWorker === "") {
    return `the plan adopts ${listed}, but service.yaml alchemy.adoptWorker is not set. Nothing is adopted without that field (docs/state.md)`;
  }
  if (adoptWorker !== stack) {
    return `service.yaml alchemy.adoptWorker is ${escapeForDisplay(adoptWorker)}, not the stack id ${escapeForDisplay(stack)}`;
  }
  if (rows.length !== 1) {
    return `the plan adopts ${rows.length} things (${listed}); only the one Worker named ${escapeForDisplay(stack)} may be adopted`;
  }
  const [row] = rows;
  const name = row.props?.name;
  if (name !== stack) {
    return `the plan adopts ${listed} named ${typeof name === "string" ? escapeForDisplay(name) : "(unknown)"}; only the Worker named exactly ${escapeForDisplay(stack)} may be adopted`;
  }
  return "";
}

/** The headline lines for a plan that adopts the Worker (printed above the rows). */
export function adoptionHeadline(document) {
  return adoptedRows(document).map(
    (row) =>
      `ADOPTS Worker ${escapeForDisplay(typeof row.props?.name === "string" ? row.props.name : row.fqn)}: not made by Alchemy; this apply takes it over and writes Alchemy's tags (service.yaml alchemy.adoptWorker)`,
  );
}

/**
 * A note when the field is set and nothing needs adopting: the person removes it by pull request.
 * Never printed while any adopted row, or any row that may adopt at apply time, is in the plan.
 */
export function adoptionNote({ document, adoptWorker }) {
  if (adoptWorker === undefined || adoptWorker === "") return "";
  if (adoptedRows(document).length > 0 || deferredRows(document).length > 0) return "";
  return "note        service.yaml alchemy.adoptWorker is set but nothing needs adopting (the Worker is already Alchemy's, or does not exist); remove the field by pull request";
}
