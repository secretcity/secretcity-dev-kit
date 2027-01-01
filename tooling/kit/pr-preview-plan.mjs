// The plan step of a Preview deploy or teardown (docs/design/pr-previews.md): plans the stage in this process
// with the same engine the guarded production plan uses, prints one line per resource, and refuses
// (exit 3) when the plan adopts anything or names a resource that does not carry the stage as a whole
// segment (decision record 0003, section 5), or when the loaded stack chose any state store but the
// preview account's default. It changes nothing: plan only, never an apply.
//
// Started only by tooling/kit/pr-preview.mjs, with the guards' environment: `node
// tooling/kit/pr-preview-plan.mjs pr-<n> [--teardown]`. It refuses to start without CI=true and a preview owner.
import { stampedMode } from "alchemy/ProviderMode";
import { fileURLToPath } from "node:url";
import {
  PREVIEW_STATE_STORE,
  chosenStoreProblem,
  isPreviewStage,
  planNamesProblem,
  previewWorkerName,
  validatePreviewUrl,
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

function settled(node) {
  const state = node.state;
  return (
    ["created", "updated"].includes(state?.status) &&
    !state.propsIncomplete &&
    state.fqn === node.resource.FQN &&
    state.resourceType === node.resource.Type &&
    state.attr &&
    state.props
  );
}

// A destroy plan comes from persisted rows, without today's resource declarations.
// Compare the provider's physical identity with the name the stage guard checks.
const compactId = /^[a-f0-9]{32}$/;
const databaseId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const removalNames = new Map([
  ["Cloudflare.Worker", ["name", "workerName", "workerId", compactId]],
  ["Cloudflare.D1Database", ["name", "databaseName", "databaseId", databaseId]],
  ["Cloudflare.KV.Namespace", ["title", "title", "namespaceId", compactId]],
  ["Cloudflare.R2.Bucket", ["name", "bucketName"]],
  ["Cloudflare.Queues.Queue", ["name", "queueName", "queueId", compactId]],
  ["Cloudflare.Queues.Consumer", ["scriptName", "scriptName", "consumerId", compactId]],
]);

const emptyList = (value) => value === undefined || (Array.isArray(value) && value.length === 0);

// Legacy Worker state mixed workers.dev origins and custom domains. Only accept
// the same stage URL as the deploy guard, on the Worker that recorded it.
function ordinaryDomains(domains, worker, stackId, stage) {
  if (emptyList(domains)) return true;
  if (!Array.isArray(domains) || worker !== previewWorkerName(stackId, stage)) return false;
  return domains.every((entry) => {
    const value = typeof entry === "string" ? entry : entry?.hostname;
    if (typeof value !== "string") return false;
    const absolute = typeof entry === "string" && value.startsWith("https://");
    if (!absolute && value.includes("/")) return false;
    try {
      validatePreviewUrl(absolute ? value : "https://" + value, { stackId, stage });
      return true;
    } catch {
      return false;
    }
  });
}

// beta.85 can also remove attachments or target a parent through provider outputs,
// even when a property is absent from the original declaration.
function extraTargets({ attr, props, resourceType }, stackName, stage) {
  if (resourceType === "Cloudflare.Worker") {
    if (
      !emptyList(props.domains) ||
      !ordinaryDomains(attr.domains, attr.workerName, stackName, stage)
    )
      return true;
    for (const source of [attr, props]) {
      if (
        !emptyList(source.routes) ||
        !emptyList(source.affinityZoneIds) ||
        !emptyList(source.domain) ||
        ["namespace", "versionOf", "previewOf", "previewId", "previewName"].some(
          (key) => source[key] !== undefined,
        )
      )
        return true;
    }
  }
  if (resourceType === "Cloudflare.R2.Bucket") {
    return (
      !emptyList(attr.domains) ||
      !emptyList(props.domains) ||
      props.forceDestroy === true ||
      typeof attr.jurisdiction !== "string" ||
      !attr.jurisdiction ||
      attr.jurisdiction !== (props.jurisdiction ?? "default")
    );
  }
  return false;
}

function removalMatches(plan, stackName, stage, account) {
  const { native, stack } = plan;
  if (
    !stackName ||
    stack?.name !== stackName ||
    stack.stage !== stage ||
    typeof account !== "string" ||
    !compactId.test(account) ||
    native?.destroy !== true ||
    !native.deletions ||
    Array.isArray(native.deletions) ||
    typeof native.deletions !== "object" ||
    Object.keys(native.resources).length ||
    Object.keys(native.actions).length ||
    Object.keys(native.actionDeletions).length
  )
    return false;
  const ids = new Set();
  const names = new Set();
  for (const [key, node] of Object.entries(native.deletions)) {
    const fields = removalNames.get(node?.resource?.Type);
    if (!fields || node.action !== "delete" || node.resource.FQN !== key || !settled(node))
      return false;
    const { props, attr, resourceType } = node.state;
    const [property, attribute, idKey, format] = fields;
    const name = props[property];
    if (
      stampedMode(node.state) !== "live" ||
      attr.accountId !== account ||
      typeof name !== "string" ||
      name !== attr[attribute] ||
      extraTargets(node.state, stackName, stage)
    )
      return false;
    // Consumers on distinct queues may share one script. R2 uses its bucket name.
    if (resourceType !== "Cloudflare.Queues.Consumer") {
      const target = resourceType + ":" + name;
      if (names.has(target)) return false;
      names.add(target);
    }
    if (idKey) {
      const id = attr[idKey];
      if (typeof id !== "string" || !format.test(id) || ids.has(resourceType + ":" + id))
        return false;
      ids.add(resourceType + ":" + id);
    }
  }
  return true;
}

// The planner resolves a declared queue reference to an id after the first apply. Trust an
// existing edge only when both stored resources and both sets of provider attributes agree.
function storedQueue(consumer, nodes, previewAccountId) {
  if (!settled(consumer)) return;
  const { props, attr, fqn } = consumer.state;
  const present = (value) => typeof value === "string" && value.trim() !== "";
  if (
    typeof previewAccountId !== "string" ||
    !/^[0-9a-f]{32}$/.test(previewAccountId) ||
    attr.accountId !== previewAccountId ||
    ![attr.queueId, attr.consumerId, attr.scriptName].every(present) ||
    attr.queueId !== props.queueId ||
    attr.scriptName !== props.scriptName ||
    attr.deadLetterQueue !== props.deadLetterQueue
  )
    return;
  const candidates = nodes.filter(
    (node) =>
      node?.resource.Type === "Cloudflare.Queues.Queue" &&
      node.state?.attr?.queueId === props.queueId,
  );
  const [queue] = candidates;
  if (candidates.length !== 1 || !settled(queue)) return;
  const state = queue.state;
  if (
    state.attr.accountId === previewAccountId &&
    present(state.attr.queueName) &&
    state.attr.queueName === state.props.name &&
    state.attr.queueName !== props.deadLetterQueue &&
    Array.isArray(state.downstream) &&
    state.downstream.includes(fqn)
  )
    return queue;
}

// planDocument deliberately replaces every Output with the same marker. Check the original
// declarations as well, including on a no-op where the plan only shows the stored values.
async function consumerReferenceProblem(native, resolved, previewAccountId) {
  const { isExpr, isPropExpr, isResourceExpr } = await import("alchemy/Output");
  const resources = Object.values(native?.resources ?? {});
  const nodes = [...resources, ...Object.values(native?.deletions ?? {})];
  const consumers = nodes.filter((node) => node?.resource.Type === "Cloudflare.Queues.Consumer");
  if (consumers.length === 0) return "The Preview cannot read the original queue consumer plan.";

  function source(value, type, attribute) {
    if (!isExpr(value) || !isPropExpr(value) || value.identifier !== attribute) return;
    if (!isResourceExpr(value.expr)) return;
    const owner = resources.find((entry) => entry.resource === value.expr.src);
    if (owner?.resource.Type === type) return owner;
  }
  function nameOf(node) {
    const name = (node?.props ?? node?.state?.props)?.name;
    if (typeof name === "string") return name;
  }

  for (const node of consumers) {
    const prior = storedQueue(node, nodes, previewAccountId);
    if (node.state != null) {
      if (!prior) return "The Preview cannot verify the stored consumer and its queueId.";
      resolved.set(node.resource.FQN, node.state.props.queueId);
    }
    if (node.action === "delete" || node.action === "orphaned") {
      if (!prior) return "The Preview cannot verify the queue consumer being removed.";
      continue;
    }
    const declared = node.resource.Props ?? node.props;
    const input = source(declared?.queueId, "Cloudflare.Queues.Queue", "queueId");
    const queue = nameOf(input);
    if (!queue) return "Use the queueId output of a named queue in this plan.";
    const effective = node.props ?? node.state?.props;
    if (typeof effective?.queueId === "string") {
      if (prior !== input || effective.queueId !== prior.state.attr.queueId) {
        return "The queueId does not match this consumer's stored queue.";
      }
    } else if (
      !["create", "replace"].includes(input.action) ||
      source(effective?.queueId, "Cloudflare.Queues.Queue", "queueId") !== input
    ) {
      return "Use the queueId output of a named queue this plan creates.";
    }
    for (const [key, type, attribute] of [
      ["scriptName", "Cloudflare.Worker", "workerName"],
      ["deadLetterQueue", "Cloudflare.Queues.Queue", "queueName"],
    ]) {
      const value = declared[key];
      if (key === "deadLetterQueue" && value === undefined && effective[key] === undefined)
        continue;
      const name = typeof value === "string" ? value : nameOf(source(value, type, attribute));
      const actual = effective[key];
      const target = typeof actual === "string" ? actual : nameOf(source(actual, type, attribute));
      if (!name || name !== target)
        return `Use a stage name or a named ${type}'s ${attribute} output for ${key}.`;
      if (key === "deadLetterQueue" && name === queue)
        return "A consumer's deadLetterQueue would send failures back to its input queue.";
    }
  }
  return "";
}

/**
 * Plans `stage` with `engine.plan({ stage })`, prints the rows (names, never property values) and
 * returns the exit code. `toDocument` is plan-code's `planDocument`; both are injected for tests.
 */
export async function runPlanCheck({
  stage,
  engine,
  toDocument,
  out,
  err,
  previewAccountId,
  teardown = false,
  stackName,
}) {
  if (!isPreviewStage(stage)) {
    err("Usage: node tooling/kit/pr-preview-plan.mjs pr-<number> [--teardown]");
    return EXIT.usage;
  }
  let handle;
  try {
    handle = await engine.plan(teardown ? { stage, previewTeardown: true } : { stage });
    // The store the loaded stack actually chose, not a value this script made up.
    const storeProblem = chosenStoreProblem(handle.stackSettings?.chosenStateStore);
    if (storeProblem !== "") {
      err(`REFUSED STATE_STORE_NOT_PREVIEW_DEFAULT: ${storeProblem}`);
      return EXIT.storeRefused;
    }
    if (teardown && !removalMatches(handle.stackPlan, stackName, stage, previewAccountId)) {
      err(
        "REFUSED PLAN_TOUCHES_OTHER_NAMES: Unable to confirm every saved resource belongs to this Preview.",
      );
      return EXIT.refused;
    }
    const document = toDocument(handle.stackPlan);
    for (const row of document.resources) {
      const name = typeof row.props?.name === "string" ? row.props.name : "";
      out(
        `${printable(row.action).padEnd(9)} ${printable(row.type)} ${printable(name || row.fqn)}`,
      );
    }
    const resolved = new Map();
    const referenceProblem = document.resources.some(
      (row) => row.type === "Cloudflare.Queues.Consumer",
    )
      ? await consumerReferenceProblem(handle.stackPlan.native, resolved, previewAccountId)
      : "";
    const problem = referenceProblem || planNamesProblem(document.resources, stage, resolved);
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
  const teardown = process.argv[3] === "--teardown";
  if (process.argv.length !== (teardown ? 4 : 3)) process.exit(EXIT.usage);
  const env = process.env;
  // buildChildEnv sets this from the account the parent guard has already checked.
  const previewAccountId = env.CLOUDFLARE_ACCOUNT_ID;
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
    stackName: manifest.id,
    teardown,
    previewAccountId,
    engine: makeEngine({ stateStore: PREVIEW_STATE_STORE, env }),
    toDocument: planDocument,
    out: (line) => console.log(line),
    err: (line) => console.error(line),
  });
  process.exit(code);
}
