// Reads a 1.x `apps/web/cloudflare.config.ts` and turns the bindings an app added into the text of
// `infra/app.ts`, where 2.0 keeps an app's own resources and secrets. Plain Node with no
// dependencies: Copier runs it from the kit's clone, which has no `node_modules`.
//
// It converts only what Alchemy 2.0.0-beta.85 states without a guess: a secret, a literal text value,
// an R2 bucket or a Queue producer named by a literal. Everything else becomes a refusal that names
// the file, the binding and what to write. It never edits `cloudflare.config.ts`.

/** The names the 1.x kit binds itself; they are never converted (`KIT_BINDINGS` in infra/context.ts). */
export const KIT_ENV_NAMES = new Set([
  "APP_ENV",
  "ACCESS_TEAM_DOMAIN",
  "ACCESS_AUD",
  "APP_ROLES",
  "DB",
  "ASSETS",
  "LOCAL_USER_EMAIL",
  "LOCAL_USER_GROUPS",
  "PREVIEW_AGENT_CLIENT_ID",
  "PREVIEW_AGENT_ROLE",
]);

/** Names that belong to the deployer or the tooling and are never an app's secret (app-secret.mjs refuses them too). */
const DEPLOY_CREDENTIAL = /^(?:CLOUDFLARE_|ALCHEMY_|BASELINE_CHECK_)/i;
export const CONFIG_PATH = "apps/web/cloudflare.config.ts";
export const MIGRATION_MARKER =
  "// Written by the kit's 2.0 migration from apps/web/cloudflare.config.ts.";

/** Replaces comments with spaces (keeping strings), so offsets stay the same. */
export function blankComments(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (c === "/" && n === "/") {
      while (i < source.length && source[i] !== "\n") out += (i++, " ");
    } else if (c === "/" && n === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, " ");
      i = stop;
    } else if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== c) j += source[j] === "\\" ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/** Index of the bracket that closes the one at `open`, or -1. Expects comment-free text. */
function closing(text, open) {
  const pairs = { "{": "}", "(": ")", "[": "]" };
  const stack = [];
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      i = j;
    } else if (pairs[c]) {
      stack.push(pairs[c]);
    } else if (c === "}" || c === ")" || c === "]") {
      if (stack.pop() !== c) return -1;
      if (stack.length === 0) return i;
    }
  }
  return -1;
}

/** Splits at commas that sit outside every bracket and string. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length && text[j] !== c) j += text[j] === "\\" ? 2 : 1;
      i = j;
    } else if ("{([".includes(c)) depth += 1;
    else if ("})]".includes(c)) depth -= 1;
    else if (c === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

const squash = (text) =>
  text
    .replace(/\s+/g, " ")
    .replace(/,\s*([}\])])/g, "$1")
    .trim();

/**
 * The shape of a config file: its `worker.env` entries (a key and its squashed expression, or a
 * spread) and the rest of the file with the env body removed.
 * Returns `{ error }` when the file does not have one `env: { ... }` object.
 */
export function parseConfig(source) {
  const text = blankComments(source);
  const found = [...text.matchAll(/\benv\s*:\s*\{/g)];
  if (found.length !== 1)
    return {
      error: `it has ${found.length} \`env: {\` objects, and the migration reads exactly one`,
    };
  const open = found[0].index + found[0][0].length - 1;
  const close = closing(text, open);
  if (close === -1) return { error: "its `env` object is not closed" };
  const entries = [];
  for (const part of splitTopLevel(text.slice(open + 1, close))) {
    const spread = /^\.\.\.([\s\S]+)$/.exec(part);
    if (spread) {
      entries.push({ spread: squash(spread[1]) });
      continue;
    }
    const keyed = /^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]+)$/.exec(part);
    if (!keyed)
      return {
        error: `an entry in \`env\` is not \`NAME: value\` or a spread: ${squash(part).slice(0, 60)}`,
      };
    entries.push({ name: keyed[1], expression: squash(keyed[2]) });
  }
  const rest = squash(`${text.slice(0, open + 1)}${text.slice(close)}`);
  return { entries, rest };
}

/** `a ? b : c` split at its top-level `?` and matching `:`; `undefined` when it is not one. */
function ternary(expression) {
  let depth = 0;
  let question = -1;
  let nested = 0;
  for (let i = 0; i < expression.length; i += 1) {
    const c = expression[i];
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < expression.length && expression[j] !== c) j += expression[j] === "\\" ? 2 : 1;
      i = j;
    } else if ("{([".includes(c)) depth += 1;
    else if ("})]".includes(c)) depth -= 1;
    else if (depth === 0 && c === "?" && expression[i + 1] !== "." && expression[i + 1] !== "?") {
      if (question === -1) question = i;
      else nested += 1;
    } else if (depth === 0 && c === ":" && question !== -1) {
      if (nested === 0) {
        return {
          test: expression.slice(0, question).trim(),
          whenTrue: expression.slice(question + 1, i).trim(),
          whenFalse: expression.slice(i + 1).trim(),
        };
      }
      nested -= 1;
    }
  }
  return undefined;
}

const stringLiteral = (text) => {
  const match = /^(?:"([^"\\]*)"|'([^'\\]*)')$/.exec(text.trim());
  return match ? (match[1] ?? match[2]) : undefined;
};

/** `{ name: "x" }` as an object of string values; `undefined` when it holds anything else. */
function literalObject(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return undefined;
  const result = {};
  for (const part of splitTopLevel(trimmed.slice(1, -1))) {
    const keyed = /^([A-Za-z_$][\w$]*)\s*:\s*([\s\S]+)$/.exec(part);
    const value = keyed && stringLiteral(keyed[2]);
    if (value === undefined) return undefined;
    result[keyed[1]] = value;
  }
  return result;
}

const call = (expression) => {
  const match = /^bindings\.(\w+)\(([\s\S]*)\)$/.exec(expression.trim());
  return match ? { kind: match[1], args: match[2].trim() } : undefined;
};

const pascal = (name) =>
  name
    .toLowerCase()
    .split("_")
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join("");
const kebab = (name) => name.toLowerCase().replace(/_/g, "-");

/**
 * Classifies one binding the app added. Returns `{ convert }` with the text to write, or
 * `{ refuse }` with what the person must write by hand.
 */
export function convertBinding({ name, expression }) {
  const here = `${CONFIG_PATH}, binding ${name}`;
  const refuse = (why, write) => ({
    refuse: `${here}: ${why}. In infra/app.ts, ${write}`,
  });
  const generic = (kind) =>
    refuse(
      `\`bindings.${kind}\` has no conversion the migration can state without guessing`,
      `declare the resource with Alchemy (docs/upgrades.md and the add-resource skill show how) and return it in \`env\` as ${name}. If Alchemy 2.0.0-beta.85 cannot express it, stop and tell the kit's maintainers; do not edit alchemy.run.ts.`,
    );

  const whole = ternary(expression);
  if (whole && /^ctx\.isPreview$/.test(whole.test)) {
    const a = stringLiteral(whole.whenTrue);
    const b = stringLiteral(whole.whenFalse);
    if (a !== undefined && b !== undefined) {
      return {
        convert: {
          name,
          kind: "text",
          code: `context.isProduction ? ${JSON.stringify(b)} : ${JSON.stringify(a)}`,
        },
      };
    }
  }
  let production;
  let previewArgs;
  let differsByStage = false;
  if (whole && /^ctx\.isPreview$/.test(whole.test)) {
    const a = call(whole.whenTrue);
    const b = call(whole.whenFalse);
    if (!a || !b || a.kind !== b.kind) return generic("(a different binding per stage)");
    production = b;
    previewArgs = a.args;
    differsByStage = true;
  } else {
    production = call(expression);
    if (production) {
      const inner = ternary(production.args);
      if (inner && /^ctx\.isPreview$/.test(inner.test)) {
        previewArgs = inner.whenTrue.trim();
        production = { kind: production.kind, args: inner.whenFalse.trim() };
        differsByStage = true;
      }
    }
  }
  if (!production) {
    // `ctx.isPreview ? "a" : "b"` and other plain expressions
    if (whole && /^ctx\.isPreview$/.test(whole.test)) {
      const a = stringLiteral(whole.whenTrue);
      const b = stringLiteral(whole.whenFalse);
      if (a !== undefined && b !== undefined) {
        return {
          convert: {
            name,
            kind: "text",
            code: `context.isProduction ? ${JSON.stringify(b)} : ${JSON.stringify(a)}`,
          },
        };
      }
    }
    return refuse(
      `its value is not a \`bindings.<kind>(...)\` call the migration understands (${expression.slice(0, 60)})`,
      `bind ${name} with context (context.secret("NAME") for a secret, a Cloudflare resource, or a plain string) and return it in \`env\`.`,
    );
  }

  const { kind, args } = production;
  if (kind === "secret" && args === "") {
    if (DEPLOY_CREDENTIAL.test(name)) {
      return refuse(
        "the deploy credential and the tooling's own variables (CLOUDFLARE_*, ALCHEMY_*, BASELINE_CHECK_*) must never be bound into the Worker",
        `bind the secret under another name, such as APP_API_KEY, with \`context.secret("APP_API_KEY")\`, and read that name in the Worker.`,
      );
    }
    return { convert: { name, kind: "secret" } };
  }
  if (kind === "text") {
    const value = stringLiteral(args);
    if (value === undefined || differsByStage)
      return generic("text (a value that is not one literal)");
    return { convert: { name, kind: "text", code: JSON.stringify(value) } };
  }
  if (kind === "r2" || kind === "queue") {
    const options = literalObject(args);
    if (
      !options ||
      options.name === undefined ||
      Object.keys(options).some((key) => key !== "name")
    ) {
      return refuse(
        `\`bindings.${kind}\` has options other than a literal \`name\`, such as a jurisdiction or a consumer`,
        `declare ${kind === "r2" ? "`Cloudflare.R2.Bucket`" : "`Cloudflare.Queues.Queue`"} with those options and return it in \`env\` as ${name}; the existing name is ${options?.name ?? "in the config"}.`,
      );
    }
    const preview = previewArgs === undefined ? undefined : literalObject(previewArgs)?.name;
    return { convert: { name, kind, resourceName: options.name, previewName: preview } };
  }
  if (kind === "kv") {
    const options = literalObject(args);
    return refuse(
      "a KV binding names the namespace by its id, and Alchemy declares a namespace by its title, which the config does not hold",
      `write \`const ${kind}${pascal(name)} = yield* Cloudflare.KV.Namespace("${pascal(name)}", { title: "<the namespace's current title: Cloudflare dashboard, Workers KV${options?.id ? `, id ${options.id}` : ""}>" })\` and return it in \`env\` as ${name}. Check that the plan adopts the namespace and does not create a second one.`,
    );
  }
  if (kind === "d1") {
    return refuse(
      "a second D1 database needs its migrations folder and its existing id, which the migration cannot state",
      `declare it with \`Cloudflare.D1.Database\` (its \`name\` is the database's current name, \`migrations\` the folder of its SQL files) and return it in \`env\` as ${name}.`,
    );
  }
  return generic(kind);
}

/** The text of a binding's resource name for a stage that is not production. */
const nonProduction = (name) => `context.name(${JSON.stringify(kebab(name))})`;

/** The text of `infra/app.ts` for the converted bindings (an array of `convert` results). */
/**
 * 1.x declared a Preview resource next to each production one. The first 2.0 apply would delete it as an
 * orphan, so production declares it again with the `retain` policy and binds it to nothing (the same
 * choice the kit makes for `UsersPreview` in alchemy.run.ts). This is the one place that decides it.
 */
export function renderPreviewRetention(item, constructor) {
  if (!item.previewLogicalId || !item.previewName) return [];
  return [
    "    if (context.isProduction) {",
    `      // 1.x's Preview ${item.kind === "r2" ? "bucket" : "queue"} for ${item.name}: kept, bound to nothing, never deleted by a plan.`,
    `      yield* ${constructor}(${JSON.stringify(item.previewLogicalId)}, {`,
    `        name: ${JSON.stringify(item.previewName)},`,
    "      }).pipe(Alchemy.RemovalPolicy.retain());",
    "    }",
  ];
}

export function renderInfraApp(converted) {
  const resources = converted.filter((item) => item.kind === "r2" || item.kind === "queue");
  const lines = [];
  const imports = [];
  if (resources.length > 0)
    imports.push(
      'import * as Alchemy from "alchemy";',
      'import * as Cloudflare from "@alchemy.run/cloudflare";',
    );
  imports.push('import * as Effect from "effect/Effect";');
  imports.push('import type { AppInfraContext } from "./context.ts";');
  lines.push(...imports, "", MIGRATION_MARKER);
  lines.push(
    "// Each binding below stood in cloudflare.config.ts. Check the next `vp run infra:plan` before anyone",
    "// applies it: a resource that already exists must be adopted, not created a second time.",
    "// Add your own resources in this file (docs/upgrades.md).",
    "export default function appInfra(context: AppInfraContext) {",
    "  return Effect.gen(function* () {",
  );
  const env = [];
  for (const item of converted) {
    const variable = `${item.name.toLowerCase().replace(/_([a-z0-9])/g, (_m, c) => c.toUpperCase())}`;
    if (item.kind === "secret") {
      lines.push(`    const ${variable} = yield* context.secret(${JSON.stringify(item.name)});`);
      env.push(`${item.name}: ${variable}`);
    } else if (item.kind === "text") {
      env.push(`${item.name}: ${item.code}`);
    } else {
      const constructor = item.kind === "r2" ? "Cloudflare.R2.Bucket" : "Cloudflare.Queues.Queue";
      lines.push(
        `    const ${variable} = yield* ${constructor}(${JSON.stringify(item.logicalId ?? pascal(item.name))}, {`,
        `      name: context.isProduction ? ${JSON.stringify(item.resourceName)} : ${nonProduction(item.name)},`,
        "    }).pipe(Alchemy.RemovalPolicy.retain(context.isProduction));",
      );
      lines.push(...renderPreviewRetention(item, constructor));
      env.push(`${item.name}: ${variable}`);
    }
  }
  const inline = `    return { env: { ${env.join(", ")} } };`;
  const wrapped = `      env: { ${env.join(", ")} },`;
  if (inline.length <= 100) lines.push(inline);
  else if (wrapped.length <= 100) lines.push("    return {", wrapped, "    };");
  else
    lines.push(
      "    return {",
      "      env: {",
      ...env.map((entry) => `        ${entry},`),
      "      },",
      "    };",
    );
  lines.push("  });", "}", "");
  return lines.join("\n");
}

/**
 * Classifies a 1.x config against the release's own config. `current` and `release` are
 * `parseConfig` results. Returns the bindings the app added and the problems found.
 */
export function classifyConfig({ current, release }) {
  const problems = [];
  if (current.error) return { converted: [], problems: [`${CONFIG_PATH}: ${current.error}.`] };
  if (release.error)
    return { converted: [], problems: [`the release's ${CONFIG_PATH}: ${release.error}.`] };
  if (current.rest !== release.rest) {
    problems.push(
      `${CONFIG_PATH}: it differs from the release it was copied from outside \`env\` (the Worker's name, domain, triggers, assets or the code above it). 2.0 declares the Worker in alchemy.run.ts, which is the kit's, and has no extension point for that setting. Say what you changed, so the kit can offer it as an option, or ask the person about detaching (docs/upgrades.md). Nothing was changed.`,
    );
  }
  const releaseNamed = new Map(
    release.entries.filter((e) => e.name).map((e) => [e.name, e.expression]),
  );
  const releaseSpreads = new Set(release.entries.filter((e) => e.spread).map((e) => e.spread));
  const converted = [];
  for (const entry of current.entries) {
    if (entry.spread !== undefined) {
      if (!releaseSpreads.has(entry.spread)) {
        problems.push(
          `${CONFIG_PATH}: \`...${entry.spread.slice(0, 60)}\` in \`env\` is not in the release. In infra/app.ts, bind what it adds by name through \`env\`.`,
        );
      }
      continue;
    }
    if (releaseNamed.has(entry.name)) {
      if (releaseNamed.get(entry.name) !== entry.expression) {
        problems.push(
          `${CONFIG_PATH}, binding ${entry.name}: it is a binding the kit makes itself, and you changed it. 2.0 builds it in alchemy.run.ts from service.yaml; set the option in service.yaml if there is one (docs/upgrades.md), or ask the person about detaching. Nothing was changed.`,
        );
      }
      continue;
    }
    if (KIT_ENV_NAMES.has(entry.name)) {
      problems.push(
        `${CONFIG_PATH}, binding ${entry.name}: the kit binds this name itself in 2.0; choose another name in infra/app.ts.`,
      );
      continue;
    }
    const result = convertBinding(entry);
    if (result.refuse) problems.push(result.refuse);
    else converted.push(result.convert);
  }
  return { converted, problems };
}

/** The text a declaration's `name` evaluates to: a string, or a template of only `${stackName}` and plain text. */
function resolveName(value, stackName) {
  const plain = /^(?:"([^"\\]*)"|'([^'\\]*)')$/.exec(value);
  if (plain) return plain[1] ?? plain[2];
  const template = /^`((?:[^`$\\]|\$\{stackName\})*)`$/.exec(value);
  if (template && stackName !== undefined) return template[1].replaceAll("${stackName}", stackName);
  return undefined;
}

/**
 * Every R2 bucket and Queue declared in the app's `alchemy.run.ts`, with its stack id, the keys of its options
 * and the name it evaluates to (`undefined` when the name is an expression the migration does not understand).
 * `stackName` is the service id, which 1.x's `alchemy.run.ts` calls `stackName`. A declaration followed by anything
 * but its closing bracket (a chained `.pipe(...)`) is not listed, so the migration treats it as a declaration it cannot
 * read and refuses; it never edits or removes a declaration it did not list.
 */
export function findDeclarations(source, stackName) {
  const found = [];
  const text = blankComments(source);
  const head =
    /(?:^[ \t]*const\s+(\w+)\s*=\s*)?(?:yield\*\s*)?Cloudflare\.(R2\.Bucket|Queues\.Queue)\(\s*"([A-Za-z0-9_]+)"\s*,\s*\{/gm;
  for (const match of text.matchAll(head)) {
    const open = match.index + match[0].length - 1;
    const end = closing(text, open);
    if (end === -1) continue;
    const tail = /^\s*\)\s*;?[ \t]*\n?/.exec(text.slice(end + 1));
    if (!tail) continue;
    const entries = splitTopLevel(text.slice(open + 1, end));
    const options = entries.map((entry) => {
      const pair = /^(["']?)([A-Za-z_]\w*)\1\s*:\s*([\s\S]*)$/.exec(entry);
      return pair
        ? { key: pair[2], value: pair[3].trim() }
        : { key: entry.slice(0, 20), value: "" };
    });
    const name = options.find((option) => option.key === "name");
    found.push({
      kind: match[2] === "R2.Bucket" ? "r2" : "queue",
      id: match[3],
      variable: match[1],
      statement: source.slice(match.index, end + 1 + tail[0].length),
      keys: options.map((option) => option.key),
      name: name ? resolveName(name.value, stackName) : undefined,
    });
  }
  return found;
}

/** The text with those declarations, and every line that names a variable they declared, removed. */
export function withoutDeclarations(text, declarations) {
  let result = text;
  const variables = [];
  for (const { statement, variable } of declarations) {
    result = result.replace(statement, "");
    if (variable) variables.push(variable);
  }
  if (variables.length === 0) return result;
  const named = new RegExp(`\\b(?:${variables.join("|")})\\b`);
  return result
    .split("\n")
    .filter((line) => !named.test(line))
    .join("\n");
}
