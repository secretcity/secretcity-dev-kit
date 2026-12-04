// The plan code: a 12-character fingerprint of one exact plan, the commit it was made from, the
// stage, the stack, the account and the tool versions. docs/design/guarded-apply.md ("The plan
// code: exact derivation") is the contract; this file is its code. Pure functions, no network.
//
//   planDocument(stackPlan)   the canonical, hashable view of an Alchemy StackPlan
//   canonicalJson(value)      JSON with sorted keys and no whitespace
//   planCode(input)           XXXX-XXXX-XXXX
//   parsePlanCode(text)       { code } or { problem }
import { createHash } from "node:crypto";

// Taken when this module loads, before the stack file or any dependency of it runs: code in this
// process that later replaces `createHash` on the built-in module cannot change what a code means.
const sha256Hash = createHash;
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Output from "alchemy/Output";

/** Crockford's base 32: no I, L, O or U, so no letter reads as 1 or 0. */
export const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const BASE = ALPHABET.length;
export const MAX_DEPTH = 64;
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
/** Longest code argument looked at; anything longer is refused before parsing. */
export const MAX_CODE_ARGUMENT_BYTES = 64;
const DOMAIN = "secretcity-kit/plan-code/v1\n";

/** Thrown by {@link normalise} for a value that cannot be hashed; `message` is `<path> is <what>`. */
export class NotHashable extends Error {
  constructor(path, what) {
    super(`${path} is ${what}`);
    this.name = "NotHashable";
    this.path = path;
    this.what = what;
  }
}

const isPlainObject = (value) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

/**
 * Turns a value into plain JSON data, as the design note's step 2 says. Redacted values are never
 * read. Order matters: an Output expression is an Effect too.
 */
export function normalise(value, path = "plan", depth = 0, ancestors = new Set()) {
  if (depth > MAX_DEPTH) throw new NotHashable(path, `nested deeper than ${MAX_DEPTH} levels`);
  if (Redacted.isRedacted(value)) return { $redacted: true };
  if (Output.isExpr(value)) return { $afterApply: true };
  if (Effect.isEffect(value) || typeof value === "function") return { $computed: true };
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new NotHashable(path, `the number ${String(value)}`);
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "bigint") return { $bigint: value.toString(10) };
  if (value === undefined) return { $undefined: true };
  if (typeof value === "symbol") throw new NotHashable(path, "a symbol");
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new NotHashable(path, "an invalid date");
    return { $date: value.toISOString() };
  }
  if (value instanceof URL) return { $url: value.href };
  if (value instanceof Uint8Array) {
    return {
      $bytes: Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64"),
    };
  }
  if (ancestors.has(value)) throw new NotHashable(path, "a cycle");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      return value.map((item, index) => normalise(item, `${path}[${index}]`, depth + 1, ancestors));
    }
    if (!isPlainObject(value)) {
      const name = value?.constructor?.name;
      throw new NotHashable(path, `an instance of ${name ? name : "a class"}, not plain data`);
    }
    const result = {};
    for (const key of Object.keys(value)) {
      if (value[key] === undefined) continue;
      result[key] = normalise(value[key], `${path}.${key}`, depth + 1, ancestors);
    }
    return result;
  } finally {
    ancestors.delete(value);
  }
}

/** Objects with keys sorted by UTF-16 code unit, no whitespace, strings and numbers as JSON writes them. */
export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

const sortedUnique = (list) => [...new Set(list ?? [])].sort();
const byFqn = (a, b) => (a.fqn < b.fqn ? -1 : a.fqn > b.fqn ? 1 : 0);

/** The plan document (version 1) for the engine plan that will be applied. */
export function planDocument(stackPlan) {
  const native = stackPlan?.native;
  if (native === null || typeof native !== "object") {
    throw new NotHashable("plan", "not an engine plan (no native plan)");
  }
  const nodes = [
    ...Object.values(native.resources ?? {}),
    ...Object.values(native.deletions ?? {}).filter((node) => node !== undefined),
  ];
  const resources = nodes.map((node) => {
    const fqn = node?.resource?.FQN;
    const type = node?.resource?.Type;
    if (typeof fqn !== "string" || typeof type !== "string" || typeof node.action !== "string") {
      throw new NotHashable(
        "plan.resources",
        "a node the guard cannot read (an Alchemy upgrade moved a field)",
      );
    }
    const row = {
      fqn,
      type,
      action: node.action,
      mode: node.mode ?? null,
      prior:
        node.state === undefined || node.state === null
          ? null
          : {
              instanceId: node.state.instanceId ?? null,
              status: node.state.status ?? null,
              props: node.state.props ?? null,
            },
      bindings: (node.bindings ?? [])
        .map((binding) => ({ sid: binding.sid, action: binding.action }))
        .sort((a, b) => (a.sid < b.sid ? -1 : a.sid > b.sid ? 1 : 0)),
      downstream: sortedUnique(node.downstream),
      renamedFrom: sortedUnique(node.renamedFrom),
      deleteFirst: node.action === "replace" && node.deleteFirst === true,
    };
    if ("props" in node) row.props = node.props;
    // A create or replace that the apply may admit as a takeover of an object that already exists
    // (`deferredAdoption.adopt`): the plan row does not say `adopted`, but the apply can adopt, and an
    // adopted-then-replaced row is one of these. Only written when true, so other plans hash as before.
    if (node.deferredAdoption?.adopt === true) row.deferredAdoption = true;
    return row;
  });
  const actionNodes = [
    ...Object.values(native.actions ?? {}),
    ...Object.values(native.actionDeletions ?? {}).filter((node) => node !== undefined),
  ];
  const actions = actionNodes.map((node) => {
    const fqn = node?.def?.FQN;
    const type = node?.def?.Type;
    if (typeof fqn !== "string" || typeof type !== "string" || typeof node.action !== "string") {
      throw new NotHashable(
        "plan.actions",
        "a node the guard cannot read (an Alchemy upgrade moved a field)",
      );
    }
    return { fqn, type, action: node.action, input: node.action === "run" ? node.input : null };
  });
  const document = normalise({
    v: 1,
    resources: resources.sort(byFqn),
    actions: actions.sort(byFqn),
    output: native.output ?? null,
    destroy: native.destroy === true,
  });
  if (Buffer.byteLength(canonicalJson(document), "utf8") > MAX_DOCUMENT_BYTES) {
    throw new NotHashable("plan", "larger than 8 MiB");
  }
  return document;
}

/** Luhn mod N check symbol over `symbols` (an array of alphabet indexes). */
function checkSymbolIndex(indexes) {
  let factor = 2;
  let sum = 0;
  for (let position = indexes.length - 1; position >= 0; position -= 1) {
    let addend = factor * indexes[position];
    factor = factor === 2 ? 1 : 2;
    addend = Math.floor(addend / BASE) + (addend % BASE);
    sum += addend;
  }
  return (BASE - (sum % BASE)) % BASE;
}

/**
 * The code for one plan: `input` is `{ stack, stage, commit, account, stateStore, tools, plan }`
 * where `plan` is a {@link planDocument}. Returns `XXXX-XXXX-XXXX`.
 */
export function planCode({ stack, stage, commit, account, stateStore, tools, plan, folder = "." }) {
  if (
    typeof folder !== "string" ||
    folder === "" ||
    folder.startsWith("/") ||
    folder.split("/").includes("..")
  ) {
    throw new NotHashable("the stack folder is not a relative path inside the repository");
  }
  // The folder is in the hash for every stack that is not in the repository root, so a code for the
  // reference stack can never match the app's, and the app's own codes are the ones first designed.
  const where = folder === "." ? {} : { folder };
  const body = canonicalJson({
    v: 1,
    stack,
    stage,
    commit,
    account,
    stateStore,
    tools,
    plan,
    ...where,
  });
  const digest = sha256Hash("sha256").update(`${DOMAIN}${body}`, "utf8").digest();
  // The first 55 bits: seven bytes, shifted right by one.
  let bits = 0n;
  for (let index = 0; index < 7; index += 1) bits = (bits << 8n) | BigInt(digest[index]);
  bits >>= 1n;
  const indexes = [];
  for (let symbol = 10; symbol >= 0; symbol -= 1) {
    indexes.push(Number((bits >> BigInt(symbol * 5)) & 31n));
  }
  indexes.push(checkSymbolIndex(indexes));
  const text = indexes.map((index) => ALPHABET[index]).join("");
  return `${text.slice(0, 4)}-${text.slice(4, 8)}-${text.slice(8, 12)}`;
}

/** The printed shape of a code. */
export const PLAN_CODE_PATTERN =
  /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;

/**
 * Reads the code argument of `infra:apply`. Accepts exactly `XXXX-XXXX-XXXX` or the 12 symbols
 * with no hyphens; lowercase is read as uppercase; nothing else is normalised. A code whose check
 * symbol is wrong is "not a code the plan could print". Returns `{ code }` (with hyphens) or `{ problem }`.
 */
export function parsePlanCode(text) {
  if (typeof text !== "string") return { problem: "the plan code is missing" };
  if (Buffer.byteLength(text, "utf8") > MAX_CODE_ARGUMENT_BYTES) {
    return { problem: "that is far too long to be a plan code" };
  }
  if (text === "") return { problem: "the plan code is empty" };
  let symbols;
  if (/^[0-9A-Za-z]{12}$/.test(text)) symbols = text.toUpperCase();
  else if (/^[0-9A-Za-z]{4}-[0-9A-Za-z]{4}-[0-9A-Za-z]{4}$/.test(text)) {
    symbols = text.replaceAll("-", "").toUpperCase();
  } else {
    return {
      problem:
        "that is not a plan code. A plan code is three groups of four letters and digits, such as ABCD-1234-EFGH, or the same twelve with no hyphens",
    };
  }
  const indexes = [...symbols].map((symbol) => ALPHABET.indexOf(symbol));
  if (indexes.includes(-1)) {
    return {
      problem:
        "that is not a plan code: it has a letter the codes never use (I, L, O and U are left out so they cannot be mistaken for 1 and 0)",
    };
  }
  if (checkSymbolIndex(indexes.slice(0, 11)) !== indexes[11]) {
    return { problem: "that is not a code the plan could print; check for a typo" };
  }
  return { code: `${symbols.slice(0, 4)}-${symbols.slice(4, 8)}-${symbols.slice(8, 12)}` };
}
