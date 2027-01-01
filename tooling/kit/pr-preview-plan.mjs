// The plan step of a Preview deploy (docs/design/pr-previews.md): plans the stage in this process
// with the same engine the guarded production plan uses, prints one line per resource, and refuses
// (exit 3) when the plan adopts anything or names a resource that does not carry the stage as a whole
// segment (decision record 0003, section 5), or when the loaded stack chose any state store but the
// preview account's default. It changes nothing: plan only, never an apply.
//
// Started only by tooling/kit/pr-preview.mjs, with the guards' environment: `node
// tooling/kit/pr-preview-plan.mjs pr-<n>`. It refuses to start without CI=true and a preview owner.
import { fileURLToPath } from "node:url";
import {
  PREVIEW_STATE_STORE,
  chosenStoreProblem,
  isPreviewStage,
  planNamesProblem,
} from "./preview-stage.mjs";

/** `refused` is a plan that names or adopts what a Preview must not; `storeRefused` is a stack that chose another store. */
export const EXIT = Object.freeze({ done: 0, failed: 1, usage: 2, refused: 3, storeRefused: 4 });

const printable = (text) =>
  [...String(text)]
    .map((symbol) => {
      const code = symbol.codePointAt(0);
      return code >= 0x20 && code <= 0x7e ? symbol : `\\u{${code.toString(16)}}`;
    })
    .join("");

// planDocument deliberately replaces every Output with the same marker. Check the original
// expressions too. Only direct outputs of named resources in this plan identify their source.
async function consumerReferenceProblem(native) {
  const { isExpr, isPropExpr, isResourceExpr } = await import("alchemy/Output");
  const resources = Object.values(native?.resources ?? {});
  const nodes = [...resources, ...Object.values(native?.deletions ?? {})];
  const consumers = nodes.filter((node) => node?.resource.Type === "Cloudflare.Queues.Consumer");
  if (consumers.length === 0) return "The Preview cannot read the original queue consumer plan.";

  function sourceName(value, type, attribute) {
    if (!isExpr(value) || !isPropExpr(value) || value.identifier !== attribute) return;
    if (!isResourceExpr(value.expr)) return;
    const owner = resources.find((entry) => entry.resource === value.expr.src);
    if (!owner || owner.resource.Type !== type) return;
    if (attribute === "queueId" && owner.action !== "create" && owner.action !== "replace") return;
    const name = (owner.props ?? owner.state?.props)?.name;
    if (typeof name === "string") return name;
  }

  // planNamesProblem has checked the stage segment on literal names, including the owners'.
  for (const node of consumers) {
    for (const props of [node.props, node.state?.props]) {
      if (!props) continue;
      const queue = sourceName(props.queueId, "Cloudflare.Queues.Queue", "queueId");
      if (!queue) return "Use the queueId output of a named queue this plan creates.";
      if (
        typeof props.scriptName !== "string" &&
        !sourceName(props.scriptName, "Cloudflare.Worker", "workerName")
      ) {
        return "Use a stage name or a named Worker's workerName output for scriptName.";
      }
      const dlq = props.deadLetterQueue;
      if (dlq === undefined) continue;
      const name =
        typeof dlq === "string" ? dlq : sourceName(dlq, "Cloudflare.Queues.Queue", "queueName");
      if (!name) return "Use a stage name or a named queue's queueName output for deadLetterQueue.";
      if (name === queue)
        return "A consumer's deadLetterQueue would send failures back to its input queue.";
    }
  }
  return "";
}

/**
 * Plans `stage` with `engine.plan({ stage })`, prints the rows (names, never property values) and
 * returns the exit code. `toDocument` is plan-code's `planDocument`; both are injected for tests.
 */
export async function runPlanCheck({ stage, engine, toDocument, out, err }) {
  if (!isPreviewStage(stage)) {
    err("Usage: node tooling/kit/pr-preview-plan.mjs pr-<number>");
    return EXIT.usage;
  }
  let handle;
  try {
    handle = await engine.plan({ stage });
    // The store the loaded stack actually chose, not a value this script made up.
    const storeProblem = chosenStoreProblem(handle.stackSettings?.chosenStateStore);
    if (storeProblem !== "") {
      err(`REFUSED STATE_STORE_NOT_PREVIEW_DEFAULT: ${storeProblem}`);
      return EXIT.storeRefused;
    }
    const document = toDocument(handle.stackPlan);
    for (const row of document.resources) {
      const name = typeof row.props?.name === "string" ? row.props.name : "";
      out(
        `${printable(row.action).padEnd(9)} ${printable(row.type)} ${printable(name || row.fqn)}`,
      );
    }
    let problem = planNamesProblem(document.resources, stage);
    if (
      problem === "" &&
      document.resources.some((row) => row.type === "Cloudflare.Queues.Consumer")
    ) {
      problem = await consumerReferenceProblem(handle.stackPlan.native);
    }
    if (problem !== "") {
      err(`REFUSED PLAN_TOUCHES_OTHER_NAMES: ${problem}`);
      return EXIT.refused;
    }
    out(`plan: ${document.resources.length} resources, all named for ${stage}`);
    return EXIT.done;
  } catch (error) {
    err(`FAILED: ${error instanceof Error ? printable(error.message) : "the plan failed"}`);
    return EXIT.failed;
  } finally {
    await handle?.close?.();
  }
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  const owner = env.KIT_PREVIEW_OWNER;
  if (env.CI !== "true" || typeof owner !== "string" || owner === "") {
    console.error(
      "This runs only from tooling/kit/pr-preview.mjs (CI=true and KIT_PREVIEW_OWNER).",
    );
    process.exit(EXIT.usage);
  }
  const [{ makeEngine }, { planDocument }, { readManifest }, { readFileSync }] = await Promise.all([
    import("./infra-engine.mjs"),
    import("./plan-code.mjs"),
    import("./deploy-steps.mjs"),
    import("node:fs"),
  ]);
  const manifest = readManifest(readFileSync("service.yaml", "utf8"));
  const code = await runPlanCheck({
    stage: process.argv[2],
    engine: makeEngine({ stateStore: PREVIEW_STATE_STORE, env }),
    toDocument: planDocument,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
  process.exit(code);
}
