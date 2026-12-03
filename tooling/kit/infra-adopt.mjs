// Adopting a 1.x app's Worker (docs/state.md, "An app deployed with a 1.x kit"). A Worker that `cf deploy`
// uploaded has no Alchemy tags, so Alchemy reads it as someone else's and the first 2.0 plan stops with
// `OwnedBySomeoneElse`. The way through is a person's, explicit choice, committed to service.yaml as
// `alchemy.adoptWorker: <id>`; alchemy.run.ts then wraps only the Web Worker in `adopt(true)`.
//
// This file is the guard half. The engine never takes the global adopt switch (infra-engine.mjs), so
// the only way a plan adopts anything is that field, and the plan and the apply both refuse (exit 3)
// unless the adopted rows are exactly one `Cloudflare.Worker` named for the production stack id.
// The plan code covers the commit and every node's action, so the apply makes the same choice.
import { escapeForDisplay } from "./infra-guard.mjs";

const WORKER_TYPE = "Cloudflare.Worker";

/** The rows a plan document adopts. */
export const adoptedRows = (document) =>
  (document?.resources ?? []).filter((row) => row.action === "adopted");

const describeRow = (row) => `${escapeForDisplay(row.type)} ${escapeForDisplay(row.fqn)}`;

/**
 * `""` when the plan adopts nothing, or adopts exactly one Worker named `stack` and the field names
 * `stack`; otherwise the reason the plan is refused.
 */
export function adoptionProblem({ document, stack, adoptWorker }) {
  const rows = adoptedRows(document);
  if (rows.length === 0) return "";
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
  if (row.type !== WORKER_TYPE) {
    return `the plan adopts ${listed}; only a ${WORKER_TYPE} may be adopted`;
  }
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

/** A note when the field is set and nothing needs adopting: the person removes it by pull request. */
export function adoptionNote({ document, adoptWorker }) {
  if (adoptWorker === undefined || adoptWorker === "") return "";
  if (adoptedRows(document).length > 0) return "";
  return "note        service.yaml alchemy.adoptWorker is set but nothing needs adopting (the Worker is already Alchemy's, or does not exist); remove the field by pull request";
}
