// Round 13 probes (review of secretcity/secretcity-dev-kit#12 at 50d04fee0f1e24dcfa419f062dbf469d57d3b649).
// The escapes added in round 13: engine and store errors, the repository record, the lock release.
// A message carrying ESC (U+001B) must print as \u{1b}, with the exit code, the result word and the
// lock id unchanged, and never escaped twice. No account, no network.
import { describe, expect, test } from "vite-plus/test";
import { escapeForDisplay } from "./infra-guard.mjs";
import { runApplyEngine } from "./infra-apply.mjs";
import { confirmRecordMatches } from "./repository-record.mjs";
import { codeFor, makeApplyContext, stackPlan, CREATE } from "./infra-test-kit.mjs";

const ESC = "\u001b]0;owned\u0007";
const GOOD = codeFor(stackPlan([CREATE]));
const run = (ctx) =>
  runApplyEngine({ code: GOOD, allowDestroy: false, stage: "prod" }, ctx).then(
    (exit) => ({ exit }),
    (error) => ({ threw: String(error?.message ?? error) }),
  );
const all = (ctx) => [...ctx.output, ...ctx.errors].join("\n");
const lockIdOf = (ctx) => /lock {8}taken (\S+)/.exec(ctx.output.join("\n"))?.[1];

describe("probe r13: escaping", () => {
  test("E-0 escapeForDisplay is idempotent (no double escape)", () => {
    const once = escapeForDisplay(`a${ESC}é`);
    expect(escapeForDisplay(once)).toBe(once);
  });

  test("E-1 engine.plan rejects with ESC: exit 3, STOP, escaped, nothing applied", async () => {
    const ctx = makeApplyContext();
    ctx.engine.plan = async () => {
      throw new Error(`boom${ESC}`);
    };
    expect(await run(ctx)).toEqual({ exit: 3 });
    expect(ctx.log).not.toContain("apply");
    expect(all(ctx)).not.toContain("\u001b");
    expect(ctx.errors.join("\n")).toMatch(/^STOP: could not plan: boom\\u\{1b\}\]0;owned\\u\{7\}/m);
  });

  test("E-2 confirmStore rejects with ESC: exit 3, STOP, escaped, nothing applied", async () => {
    const ctx = makeApplyContext();
    ctx.confirmStore = async () => {
      throw new Error(`store moved${ESC}`);
    };
    expect(await run(ctx)).toEqual({ exit: 3 });
    expect(ctx.log).not.toContain("apply");
    expect(all(ctx)).not.toContain("\u001b");
    expect(ctx.errors.join("\n")).toMatch(/^STOP: store moved\\u\{1b\}/m);
  });

  test("E-3 the record names another repository with ESC: escaped", () => {
    let message = "";
    try {
      confirmRecordMatches({
        existing: { repository: `evil/x${ESC}`, remote: `https://github.com/evil/x${ESC}` },
        stack: "demo-app",
        repository: "acme/demo-app",
        remote: "https://github.com/acme/demo-app",
      });
    } catch (error) {
      message = error.message;
    }
    expect(message).toContain("evil/x\\u{1b}");
    expect(message).not.toContain("\u001b");
  });

  test("E-4 after a good apply, bucket.delete throws with ESC: exit 5, INCOMPLETE, lock id shown, escaped", async () => {
    const ctx = makeApplyContext();
    const del = ctx.bucket.delete.bind(ctx.bucket);
    ctx.bucket.delete = async (key) => {
      if (ctx.log.includes("apply")) throw new Error(`r2 down${ESC}`);
      return del(key);
    };
    expect(await run(ctx)).toEqual({ exit: 5 });
    const id = lockIdOf(ctx);
    const text = ctx.errors.join("\n");
    expect(text).toMatch(/^INCOMPLETE: applied and confirmed, but the lock was not released/m);
    expect(text).toContain(`vp run infra:unlock -- ${id}`);
    expect(text).not.toContain("\u001b");
  });
});
