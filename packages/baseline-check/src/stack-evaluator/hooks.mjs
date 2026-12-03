// Module hooks for evaluating an app's Alchemy stack without Alchemy, an account or a network.
// `alchemy` and `@alchemy.run/cloudflare` become the recorders in this folder, so the stack's
// program runs for real (its stage logic, names, bindings) and only the resource constructors are
// replaced. `effect` resolves to one copy for the stack and the recorders. The app's own
// `@secretcity/app-worker/sign-in-settings` is wrapped so an app that has not listed anyone in
// service.yaml yet still evaluates (the stack itself refuses to deploy in that case).
//
// This is a guardrail against honest mistakes, not a security boundary: a stack written to deceive
// the checker can detect that it is being evaluated (the recorders, BASELINE_CHECK_STACK_FILE, the
// global mark Symbol.for("secretcity.baseline-check.evaluating"), these hooks) and behave
// differently. The boundaries that hold are the separate Preview account, the Preview-only CI
// token, and the Preview guard and guarded apply (decisions/0003-alchemy-owns-the-app.md).
//
// So a finding is judged by who it needs. One that needs deliberately obfuscated app code, and is
// contained by the account boundary, is a note. These still block: honest code that goes wrong,
// crossing the account boundary, reaching the state store, a real run seeing `isEvaluation`, and a
// placeholder upload.
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

let ownEffectFrom = "";
let stackUrl = "";

export function initialize(data) {
  ownEffectFrom = data.ownEffectFrom;
  stackUrl = data.stackUrl;
}

const here = import.meta.url;
const stub = (name) => new URL(name, here).href;
const WRAPPED = "baseline-check-sign-in-settings:";

export async function resolve(specifier, context, nextResolve) {
  if (specifier === "alchemy" || specifier === "alchemy/AdoptPolicy") {
    return { url: stub("./alchemy-recorder.mjs"), shortCircuit: true };
  }
  if (specifier === "@alchemy.run/cloudflare") {
    return { url: stub("./cloudflare-recorder.mjs"), shortCircuit: true };
  }
  if (specifier === "effect" || specifier.startsWith("effect/")) {
    // The stack's own copy when it has one; this package's copy for a bare fixture.
    try {
      return await nextResolve(specifier, { ...context, parentURL: stackUrl });
    } catch {
      const url = pathToFileURL(createRequire(ownEffectFrom).resolve(specifier)).href;
      return { url, shortCircuit: true };
    }
  }
  if (specifier === "@secretcity/app-worker/sign-in-settings") {
    const real = await nextResolve(specifier, context);
    return { url: `${WRAPPED}${real.url}`, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(WRAPPED)) {
    const real = url.slice(WRAPPED.length);
    return {
      format: "module",
      shortCircuit: true,
      source: `
import * as real from ${JSON.stringify(real)};
export * from ${JSON.stringify(real)};
const PLACEHOLDER = "baseline-check@example.invalid";
export function readSignInSettings(path) {
  const settings = real.readSignInSettings(path);
  const roles = settings.roles;
  if (roles.adminEmails.length + roles.memberEmails.length > 0) return settings;
  return { ...settings, roles: { ...roles, adminEmails: [PLACEHOLDER] } };
}
`,
    };
  }
  return nextLoad(url, context);
}
