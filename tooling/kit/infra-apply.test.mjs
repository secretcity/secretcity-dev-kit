// `infra:apply`, end to end against fakes: every refusal path of docs/design/guarded-apply.md
// ("Must refuse") has a case here, and a meta-test at the end fails if one is missing.
import { createHash } from "node:crypto";
import { describe, expect, test } from "vite-plus/test";
import { Stop, Usage } from "./infra-guard.mjs";
import { runApply } from "./infra-apply.mjs";
import { lockKey } from "./infra-lock.mjs";
import {
  ACCOUNT,
  BUCKET_NAME,
  COMMIT,
  CREATE,
  DELETE,
  NOOP,
  STORE,
  TOKEN,
  codeFor,
  fakeEngine,
  fakeSignals,
  makeApplyContext,
  node,
  stackPlan,
} from "./infra-test-kit.mjs";

const covered = new Set();
const cover = (...names) => names.forEach((name) => covered.add(name));
const sha = (text) => createHash("sha256").update(text).digest("hex");

const PLAN = stackPlan([CREATE]);
const GOOD = codeFor(PLAN);
// Refusals before the lock are thrown as a Stop and turned into a line and an exit code by `main`;
// this does the same so every case reads one way.
const run = async (code, ctx, ...flags) => {
  try {
    return { exit: await runApply([code, ...flags], ctx), ctx };
  } catch (error) {
    if (!(error instanceof Stop)) throw error;
    ctx.errors.push(`STOP: ${error.message}`);
    return { exit: error.exit, ctx };
  }
};
const lockObject = (ctx) => ctx.bucket.objects.get(lockKey("demo-app", "prod"));
const exports_ = (ctx) => [...ctx.bucket.objects.keys()].filter((key) => key.startsWith("state/"));
const stopLine = (ctx) => ctx.errors.find((line) => line.startsWith("STOP: ")) ?? "";
const applied = (ctx) => ctx.log.includes("apply");
const untouched = (ctx) => {
  expect(applied(ctx)).toBe(false);
  expect(exports_(ctx)).toEqual([]);
  expect(lockObject(ctx)).toBeUndefined();
};

describe("a good apply", () => {
  test("runs the steps in order and prints the frozen success lines", async () => {
    const applyChecks = [];
    const ctx = makeApplyContext({
      plans: [PLAN, stackPlan([NOOP])],
      engineOptions: {
        rows: [{ fqn: "Users", status: "created" }],
        output: { url: "https://x" },
        onApply: () =>
          applyChecks.push({ exports: exports_(ctx).length, lock: Boolean(lockObject(ctx)) }),
      },
    });
    const { exit } = await run(GOOD, ctx);
    expect(exit).toBe(0);
    expect(ctx.errors).toEqual([]);
    expect(ctx.log).toEqual([
      "tempFolder",
      "clone:https://github.com/acme/demo-app:main",
      "install",
      "confirmClone",
      "engine:apply-engine",
      "checkout:https://github.com/acme/demo-app",
      "plan:prod",
      "ask",
      "readState",
      "confirmStore",
      "applying",
      "apply",
      "close",
      "plan:prod",
      "close",
      "removeFolder",
    ]);
    // The export was in the bucket, and the lock held, before the first provider call.
    expect(applyChecks).toEqual([{ exports: 1, lock: true }]);
    const [key] = exports_(ctx);
    expect(key).toMatch(
      new RegExp(
        `^state/demo-app/prod/\\d{4}-\\d\\d-\\d\\dT\\d\\d-\\d\\d-\\d\\dZ_${GOOD.replaceAll("-", "")}_${COMMIT.slice(0, 12)}\\.json$`,
      ),
    );
    const stored = ctx.bucket.objects.get(key);
    expect(stored.metadata).toMatchObject({ sha256: sha(stored.body) });
    expect(JSON.parse(stored.body)).toMatchObject({
      stack: "demo-app",
      stage: "prod",
      commit: COMMIT,
    });
    expect(lockObject(ctx)).toBeUndefined();
    expect(ctx.signals.count()).toBe(0);
    expect(ctx.output.at(-1)).toContain(`DONE: `);
  });

  test("applies the very plan object the code was computed from, and hands the engine the store token and a signal", async () => {
    const seen = [];
    const ctx = makeApplyContext({
      plans: [PLAN, stackPlan([NOOP])],
      engineOptions: {
        onApply: (handle, options) => seen.push({ plan: handle.stackPlan, options }),
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(0);
    expect(seen).toHaveLength(1);
    expect(seen[0].plan).toBe(PLAN);
    expect(seen[0].options.signal).toBeInstanceOf(AbortSignal);
  });

  test("a code typed in lowercase and without hyphens is the same code", async () => {
    const ctx = makeApplyContext({ plans: [PLAN, stackPlan([NOOP])] });
    expect((await run(GOOD.replaceAll("-", "").toLowerCase(), ctx)).exit).toBe(0);
  });

  test("a plan with nothing to change says so, exports nothing and releases the lock", async () => {
    const empty = stackPlan([NOOP]);
    const ctx = makeApplyContext({ plans: [empty] });
    const { exit } = await run(codeFor(empty), ctx);
    expect(exit).toBe(0);
    expect(ctx.output.join("\n")).toMatch(/nothing to apply/);
    untouched(ctx);
    expect(ctx.log).not.toContain("ask");
  });
});

describe("the code argument", () => {
  test("a malformed code or flag is a usage error before anything is read", async () => {
    cover("code: malformed");
    const ctx = makeApplyContext();
    await expect(runApply(["FSX3-1JKX-TGVR"], ctx)).rejects.toBeInstanceOf(Usage);
    await expect(runApply([], ctx)).rejects.toBeInstanceOf(Usage);
    await expect(runApply([GOOD, "JFHX-HSKM-WXF1"], ctx)).rejects.toBeInstanceOf(Usage);
    for (const flag of ["--allow_destroy", "--allow-destroy=yes", "--yes", "--force", "--stage"]) {
      await expect(runApply([GOOD, flag], ctx)).rejects.toBeInstanceOf(Usage);
    }
    expect(ctx.log).toEqual([]);
    expect(ctx.bucket.calls).toEqual([]);
  });
});

describe("a code for another plan", () => {
  const cases = {
    "a valid code for another plan": () => codeFor(stackPlan([DELETE])),
    "the code from another stage": () => codeFor(PLAN, { stage: "pr-1" }),
    "the code from another commit": () => codeFor(PLAN, { commit: COMMIT.replace("0", "1") }),
    "the code from another account": () => codeFor(PLAN, { account: ACCOUNT.replace("0", "1") }),
    "the code from another tool version": () =>
      codeFor(PLAN, { tools: { alchemy: "2.0.0-beta.86", cloudflare: "2.0.0-beta.85" } }),
  };
  for (const [name, make] of Object.entries(cases)) {
    test(`${name}: refused at the re-plan, and apply is never called`, async () => {
      cover(`plan: ${name}`);
      const ctx = makeApplyContext();
      const { exit } = await run(make(), ctx);
      expect(exit).toBe(3);
      expect(stopLine(ctx)).toMatch(/plan/i);
      expect(ctx.output.join("\n") + ctx.errors.join("\n")).toContain(GOOD);
      untouched(ctx);
    });
  }

  test("the plan changed between the review and the apply", async () => {
    cover("plan: changed between plan and apply");
    const reviewed = stackPlan([
      node("Users", "update", {
        props: { name: "a" },
        state: { instanceId: "1", status: "created", props: { name: "b" } },
      }),
    ]);
    const code = codeFor(reviewed);
    for (const now of [
      stackPlan([
        node("Users", "update", {
          props: { name: "a" },
          state: { instanceId: "1", status: "created", props: { name: "c" } },
        }),
      ]),
      stackPlan([
        node("Users", "update", {
          props: { name: "a" },
          state: { instanceId: "1", status: "updating", props: { name: "b" } },
        }),
      ]),
      stackPlan([reviewed.native.resources.Users, node("More", "create", { props: {} })]),
      stackPlan([]),
    ]) {
      const ctx = makeApplyContext({ plans: [now] });
      expect((await run(code, ctx)).exit).toBe(3);
      untouched(ctx);
    }
  });

  test("a plan that cannot be hashed gives no match", async () => {
    cover("plan: unhashable");
    const bad = stackPlan([node("Users", "create", { props: { when: new Map() } })]);
    const ctx = makeApplyContext({ plans: [bad] });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    untouched(ctx);
  });

  test("a plan that fails to build is a stop, not a stack trace", async () => {
    const engine = {
      plan: async () => {
        throw new Error("no credentials");
      },
      readState: async () => ({ rows: [] }),
      apply: async () => {},
    };
    const ctx = makeApplyContext({ ctx: { engine } });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(stopLine(ctx)).toMatch(/no credentials/);
    expect(lockObject(ctx)).toBeUndefined();
  });
});

describe("destroys", () => {
  const destroying = {
    delete: stackPlan([CREATE, DELETE]),
    orphaned: stackPlan([
      CREATE,
      node("Orphan", "orphaned", { state: { instanceId: "3", status: "created", props: {} } }),
    ]),
    replace: stackPlan([
      node("Users", "replace", {
        props: { name: "new" },
        deleteFirst: true,
        state: { instanceId: "1", status: "created", props: { name: "old" } },
      }),
    ]),
    "a destroy plan": stackPlan([CREATE], { destroy: true }),
  };
  for (const [name, plan] of Object.entries(destroying)) {
    test(`${name} without --allow-destroy: refused before anything is changed`, async () => {
      cover("destroy: without the flag");
      const ctx = makeApplyContext({ plans: [plan, stackPlan([NOOP])] });
      const { exit } = await run(codeFor(plan), ctx);
      expect(exit).toBe(3);
      expect(stopLine(ctx)).toMatch(/allow-destroy/);
      untouched(ctx);
    });

    test(`${name} with --allow-destroy: goes ahead`, async () => {
      const ctx = makeApplyContext({ plans: [plan, stackPlan([NOOP])] });
      expect((await run(codeFor(plan), ctx, "--allow-destroy")).exit).toBe(0);
      expect(applied(ctx)).toBe(true);
    });
  }

  test("--allow-destroy on a plan that destroys nothing is refused", async () => {
    cover("destroy: flag without destroys");
    const ctx = makeApplyContext({ plans: [PLAN] });
    expect((await run(GOOD, ctx, "--allow-destroy")).exit).toBe(3);
    untouched(ctx);
  });
});

describe("the typed stage name", () => {
  test("anything but the stage name stops before the export", async () => {
    cover("confirmation: not typed");
    for (const answer of ["", "yes", "PROD", "prod ", undefined]) {
      const ctx = makeApplyContext({ ctx: { ask: async () => answer } });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      untouched(ctx);
    }
  });
});

describe("the export", () => {
  test("a put that fails, or is refused, means zero provider calls", async () => {
    cover("export: put fails");
    for (const answer of [{ status: 403 }, { status: 500 }]) {
      const ctx = makeApplyContext();
      ctx.bucket.answer = (op, key) =>
        op === "put" && key.startsWith("state/") ? answer : undefined;
      expect((await run(GOOD, ctx)).exit).toBe(3);
      expect(applied(ctx)).toBe(false);
      expect(lockObject(ctx)).toBeUndefined();
    }
    const network = makeApplyContext();
    network.bucket.failWith = (op, key) =>
      op === "put" && key.startsWith("state/")
        ? new Error("the R2 request PUT failed: TimeoutError")
        : undefined;
    expect((await run(GOOD, network)).exit).toBe(3);
    expect(applied(network)).toBe(false);
  });

  test("a state that cannot be read cannot be exported, so nothing is applied", async () => {
    const ctx = makeApplyContext({ engineOptions: { readError: new Error("denied") } });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(applied(ctx)).toBe(false);
  });

  test("a store that is missing, outdated, unknown, or a bucket that is missing or public: all stop before anything", async () => {
    cover("state: no export bucket", "state: store missing or outdated");
    const results = [
      { store: "current", bucket: "missing", bucketName: BUCKET_NAME },
      { store: "current", bucket: "public", bucketName: BUCKET_NAME },
      { store: "current", bucket: "unknown", bucketName: BUCKET_NAME },
      { store: "missing", bucket: "present", bucketName: BUCKET_NAME },
      { store: "outdated", bucket: "present", bucketName: BUCKET_NAME },
      { store: "unknown", bucket: "present", bucketName: BUCKET_NAME },
    ];
    for (const result of results) {
      const ctx = makeApplyContext({ ctx: { storeCheck: async () => result } });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      expect(ctx.log).toEqual([]);
    }
  });

  test("a store that stops reading current right before the apply stops it, lock released", async () => {
    const ctx = makeApplyContext({
      ctx: {
        confirmStore: async () => {
          throw new Error("the state store is outdated");
        },
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(applied(ctx)).toBe(false);
    expect(lockObject(ctx)).toBeUndefined();
  });
});

describe("after the export", () => {
  test("an apply that fails half way: exit 5, the lock released, no re-plan", async () => {
    cover("apply: fails after the export");
    const ctx = makeApplyContext({ engineOptions: { applyError: new Error("BucketNotEmpty") } });
    expect((await run(GOOD, ctx)).exit).toBe(5);
    expect(ctx.errors.join("\n")).toMatch(/INCOMPLETE: /);
    expect(ctx.errors.join("\n")).toContain("BucketNotEmpty");
    expect(exports_(ctx)).toHaveLength(1);
    expect(lockObject(ctx)).toBeUndefined();
    expect(ctx.log.filter((entry) => entry.startsWith("plan"))).toEqual(["plan:prod"]);
  });

  test("a re-plan that is not empty exits 5; nothing is retried", async () => {
    cover("re-plan: not empty");
    const again = stackPlan([
      node("Users", "update", {
        props: { name: "again" },
        state: { instanceId: "1", status: "created", props: { name: "x" } },
      }),
    ]);
    const ctx = makeApplyContext({ plans: [PLAN, again] });
    expect((await run(GOOD, ctx)).exit).toBe(5);
    expect(ctx.errors.join("\n")).toMatch(/INCOMPLETE: /);
    expect(ctx.log.filter((entry) => entry === "apply")).toHaveLength(1);
    expect(lockObject(ctx)).toBeUndefined();
  });

  test("a re-plan that fails: applied, could not confirm", async () => {
    cover("re-plan: fails");
    let planned = 0;
    const engine = {
      plan: async () => {
        planned += 1;
        if (planned > 1) throw new Error("state store unreachable");
        return {
          stackPlan: PLAN,
          stackSettings: { stackName: "demo-app", stateStore: STORE },
          stage: "prod",
          close: async () => {},
        };
      },
      apply: async () => {},
      readState: async () => ({ rows: [], output: null }),
    };
    const ctx = makeApplyContext({ ctx: { engine } });
    expect((await run(GOOD, ctx)).exit).toBe(5);
    expect(ctx.errors.join("\n")).toContain("state store unreachable");
    expect(lockObject(ctx)).toBeUndefined();
  });

  test("a lock that cannot be released after a good apply: exit 5 with the unlock command", async () => {
    cover("lock: not released");
    const ctx = makeApplyContext({ plans: [PLAN, stackPlan([NOOP])] });
    ctx.bucket.answer = (op, key) =>
      op === "delete" && key.startsWith("locks/") ? { status: 500 } : undefined;
    expect((await run(GOOD, ctx)).exit).toBe(5);
    const id = JSON.parse(lockObject(ctx).body).lockId;
    expect(ctx.errors.join("\n")).toContain(`infra:unlock -- ${id}`);
  });

  test("a lock that is not ours at release is not deleted: exit 5", async () => {
    cover("lock: not ours on release");
    const ctx = makeApplyContext({
      plans: [PLAN, stackPlan([NOOP])],
      engineOptions: {
        onApply: () => {
          lockObject(ctx).body = JSON.stringify({ v: 1, lockId: "e".repeat(32) });
        },
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(5);
    expect(JSON.parse(lockObject(ctx).body).lockId).toBe("e".repeat(32));
    expect(ctx.bucket.calls.filter((call) => call.op === "delete")).toEqual([]);
  });

  test("a lock lost during the apply interrupts it, skips the re-plan and the release, and exits 5", async () => {
    cover("lock: lost during apply");
    let beat;
    const ctx = makeApplyContext({
      ctx: {
        timers: {
          setInterval: (fn) => {
            beat = fn;
            return 1;
          },
          clearInterval: () => {},
        },
      },
      engineOptions: {
        onApply: async (handle, options) => {
          ctx.bucket.objects.delete(lockKey("demo-app", "prod"));
          ctx.bucket.time += 200_000;
          await beat();
          await new Promise((resolve) => setTimeout(resolve, 10));
          expect(options.signal.aborted).toBe(true);
        },
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(5);
    expect(ctx.errors.join("\n")).toMatch(/lock/i);
    expect(ctx.log.filter((entry) => entry.startsWith("plan"))).toEqual(["plan:prod"]);
    expect(ctx.bucket.calls.filter((call) => call.op === "delete")).toEqual([]);
  });
});

describe("the lock", () => {
  test("a second apply while the first holds it is refused, plans nothing, and leaves the lock", async () => {
    cover("lock: concurrent apply");
    const ctx = makeApplyContext();
    await ctx.bucket.put(
      lockKey("demo-app", "prod"),
      JSON.stringify({ v: 1, lockId: "a".repeat(32), host: "other-host", user: "sam", pid: 7 }),
      { ifNoneMatch: "*" },
    );
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(ctx.log.filter((entry) => entry.startsWith("plan"))).toEqual([]);
    expect(JSON.parse(lockObject(ctx).body).lockId).toBe("a".repeat(32));
  });

  test("a lock with no heartbeat for ten minutes is still refused, with the unlock command", async () => {
    cover("lock: stale");
    const ctx = makeApplyContext();
    await ctx.bucket.put(
      lockKey("demo-app", "prod"),
      JSON.stringify({ v: 1, lockId: "b".repeat(32), host: "h", user: "u", pid: 1 }),
      { ifNoneMatch: "*" },
    );
    ctx.bucket.time += 10 * 60_000;
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(stopLine(ctx)).toContain(`infra:unlock -- ${"b".repeat(32)}`);
    expect(lockObject(ctx)).toBeDefined();
  });
});

describe("interrupts", () => {
  const interruptedAtPrompt = async (emit) => {
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals,
      ctx: {
        ask: (question, options) =>
          new Promise((resolve, reject) => {
            options?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
            emit(signals);
          }),
      },
    });
    const exit = await runApply([GOOD], ctx);
    return { exit, ctx, signals };
  };

  for (const name of ["SIGINT", "SIGTERM"]) {
    test(`${name} before the apply releases the lock and applies nothing`, async () => {
      cover("signal: before apply");
      const { exit, ctx, signals } = await interruptedAtPrompt((s) => s.emit(name));
      expect(exit).toBe(3);
      expect(lockObject(ctx)).toBeUndefined();
      expect(applied(ctx)).toBe(false);
      expect(exports_(ctx)).toEqual([]);
      expect(signals.count()).toBe(0);
    });
  }

  test("a repeat of SIGTERM or SIGHUP while the stop runs is ignored; only a second SIGINT leaves", async () => {
    cover("signal: repeats");
    const { exit, ctx, signals } = await interruptedAtPrompt((s) => {
      s.emit("SIGHUP");
      s.emit("SIGTERM");
      s.emit("SIGHUP");
      s.emit("SIGTERM");
    });
    expect(exit).toBe(3);
    expect(ctx.log.some((entry) => entry.startsWith("exit:"))).toBe(false);
    expect(lockObject(ctx)).toBeUndefined();
    expect(signals.count()).toBe(0);
    const second = await interruptedAtPrompt((s) => {
      s.emit("SIGTERM");
      s.emit("SIGINT");
      s.emit("SIGINT");
    });
    expect(second.ctx.log.some((entry) => entry.startsWith("exit:"))).toBe(true);
  });

  test("the engine tells the parent it is applying after the store check and before the apply, and never without it", async () => {
    cover("signal: applying notice");
    const ctx = makeApplyContext({});
    expect((await run(GOOD, ctx)).exit).toBe(0);
    const at = (entry) => ctx.log.indexOf(entry);
    expect(ctx.log.filter((entry) => entry === "applying")).toHaveLength(1);
    expect(at("confirmStore")).toBeLessThan(at("applying"));
    expect(at("applying")).toBeLessThan(at("apply"));
    for (const applying of [
      undefined,
      async () => {
        throw new Error("the channel is closed");
      },
    ]) {
      const refused = makeApplyContext({ ctx: { applying } });
      expect((await run(GOOD, refused)).exit).toBe(3);
      expect(applied(refused)).toBe(false);
      expect(lockObject(refused)).toBeUndefined();
      expect(refused.errors.join("\n")).toMatch(/nothing was applied/);
    }
  });

  test("a signal during the wait for the parent's reply is a stop: exit 3, nothing applied, lock released", async () => {
    cover("signal: during the reply");
    for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) {
      const signals = fakeSignals();
      const ctx = makeApplyContext({
        signals,
        ctx: {
          applying: async () => {
            ctx.log.push("applying");
            signals.emit(name);
          },
        },
      });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      expect(applied(ctx)).toBe(false);
      expect(lockObject(ctx)).toBeUndefined();
    }
  });

  test("once the apply phase is entered the engine never exits 3, whatever is thrown", async () => {
    cover("signal: never 3 in apply");
    for (const thrown of [new Stop("a refusal from deep inside"), new Error("a crash")]) {
      const ctx = makeApplyContext({
        engineOptions: {
          onApply: () => {
            throw thrown;
          },
        },
      });
      const exit = await run(GOOD, ctx).then(
        (result) => result.exit,
        () => "threw",
      );
      expect(exit).toBe(5);
      expect(lockObject(ctx)).toBeUndefined();
    }
  });

  test("a Stop thrown by the apply handle's close after the apply is exit 5, never 3", async () => {
    cover("signal: close throws Stop");
    const ctx = makeApplyContext({});
    const plan0 = ctx.engine.plan.bind(ctx.engine);
    let calls = 0;
    ctx.engine.plan = async (options) => {
      const handle = await plan0(options);
      calls += 1;
      if (calls === 1)
        handle.close = async () => {
          if (ctx.log.includes("apply")) throw new Stop("a refusal from the scope close");
        };
      return handle;
    };
    expect((await run(GOOD, ctx)).exit).toBe(5);
    expect(ctx.log).toContain("apply");
    expect(lockObject(ctx)).toBeUndefined();
  });

  test("a second signal leaves at once", async () => {
    cover("signal: second");
    const { ctx } = await interruptedAtPrompt((s) => {
      s.emit("SIGINT");
      s.emit("SIGINT");
    });
    expect(ctx.log.some((entry) => entry.startsWith("exit:"))).toBe(true);
  });

  test("SIGINT during the apply interrupts it, releases the lock and exits 5", async () => {
    cover("signal: during apply");
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals,
      engineOptions: { onApply: () => signals.emit("SIGINT") },
    });
    expect((await run(GOOD, ctx)).exit).toBe(5);
    expect(lockObject(ctx)).toBeUndefined();
    expect(signals.count()).toBe(0);
  });

  test("an interrupt never deletes a lock that is not its own", async () => {
    cover("signal: only own lock");
    const signals = fakeSignals();
    const ctx = makeApplyContext({
      signals,
      engineOptions: {
        onApply: () => {
          lockObject(ctx).body = JSON.stringify({ v: 1, lockId: "d".repeat(32) });
          signals.emit("SIGTERM");
        },
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(5);
    expect(JSON.parse(lockObject(ctx).body).lockId).toBe("d".repeat(32));
    expect(ctx.bucket.calls.filter((call) => call.op === "delete")).toEqual([]);
  });
});

describe("before anything is read", () => {
  const nothingRead = (ctx) => {
    expect(ctx.log).toEqual([]);
    expect(ctx.bucket.calls).toEqual([]);
  };

  test("BASELINE_CHECK_* in the shell is refused, as `deploy` refused it, and nothing is read", async () => {
    cover("environment: BASELINE_CHECK");
    const ctx = makeApplyContext({
      ctx: {
        env: {
          PATH: "/usr/bin",
          CLOUDFLARE_API_TOKEN: TOKEN,
          BASELINE_CHECK_SECRETS: "value-never-shown",
        },
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(stopLine(ctx)).toContain("BASELINE_CHECK_SECRETS");
    expect(stopLine(ctx)).toContain("belongs to the baseline checker");
    expect(stopLine(ctx)).not.toContain("value-never-shown");
    nothingRead(ctx);
  });

  test("a CI marker, with any value, even false", async () => {
    cover("environment: CI set");
    for (const name of [
      "CI",
      "GITHUB_ACTIONS",
      "GITLAB_CI",
      "BUILDKITE",
      "CIRCLECI",
      "JENKINS_URL",
      "TRAVIS",
      "TF_BUILD",
    ]) {
      for (const value of ["true", "1", "false"]) {
        const ctx = makeApplyContext({
          ctx: { env: { PATH: "/usr/bin", CLOUDFLARE_API_TOKEN: TOKEN, [name]: value } },
        });
        expect((await run(GOOD, ctx)).exit, `${name}=${value}`).toBe(3);
        expect(stopLine(ctx)).toContain(name);
        nothingRead(ctx);
      }
    }
  });

  test("an agent marker", async () => {
    cover("environment: agent markers");
    for (const name of ["CLAUDECODE", "CODEX_CLI", "CURSOR_AGENT", "GEMINI_CLI"]) {
      const ctx = makeApplyContext({
        ctx: { env: { PATH: "/usr/bin", CLOUDFLARE_API_TOKEN: TOKEN, [name]: "1" } },
      });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      expect(stopLine(ctx)).toContain(name);
      nothingRead(ctx);
    }
  });

  test("standard input or output that is a pipe or a file", async () => {
    cover("environment: no terminal");
    for (const tty of [{ stdinIsTTY: false }, { stdoutIsTTY: false }]) {
      const ctx = makeApplyContext({ ctx: tty });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      nothingRead(ctx);
    }
  });

  test("the global key", async () => {
    cover("environment: global key");
    for (const name of ["CLOUDFLARE_API_KEY", "CLOUDFLARE_EMAIL"]) {
      const ctx = makeApplyContext({
        ctx: { env: { PATH: "/usr/bin", CLOUDFLARE_API_TOKEN: TOKEN, [name]: "x" } },
      });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      expect(stopLine(ctx)).toContain(name);
      nothingRead(ctx);
    }
  });

  test("another account, an empty pin, a malformed id, or a token that cannot read the account", async () => {
    cover("environment: another account", "environment: malformed account id");
    const base = makeApplyContext().settings();
    const settings = (change) => () => ({ ...base, ...change });
    const other = "fedcba9876543210fedcba9876543210";
    const changes = [
      { accountId: other },
      { pinnedAccount: "" },
      { pinnedAccount: undefined },
      { accountId: ACCOUNT.slice(1) },
      { accountId: `${ACCOUNT}0` },
      { accountId: ACCOUNT.toUpperCase() },
      { accountId: ` ${ACCOUNT} ` },
    ];
    for (const change of changes) {
      const ctx = makeApplyContext({ ctx: { settings: settings(change) } });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      nothingRead(ctx);
    }
    const noAccess = makeApplyContext({
      ctx: { verifyAccount: async () => "the token cannot read the pinned account (HTTP 403)" },
    });
    expect((await run(GOOD, noAccess)).exit).toBe(3);
    nothingRead(noAccess);
  });

  test("a tool version that is not the catalog's pin", async () => {
    cover("environment: tool mismatch");
    const base = makeApplyContext().settings();
    for (const installed of [
      { alchemy: "2.0.0-beta.86", cloudflare: "2.0.0-beta.85" },
      { alchemy: "2.0.0-beta.85", cloudflare: "2.0.0-beta.84" },
      { cloudflare: "2.0.0-beta.85" },
    ]) {
      const ctx = makeApplyContext({
        ctx: { settings: () => ({ ...base, tools: { installed, catalog: base.tools.catalog } }) },
      });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      nothingRead(ctx);
    }
  });

  test("a stack or store name with a pr-<n> segment is refused where production is meant", async () => {
    cover("names: pr segment");
    const base = makeApplyContext().settings();
    for (const change of [
      { stack: "app-pr-12" },
      { stack: "pr-3" },
      { stack: "my-pr-7-app" },
      { stateStore: { backend: "cloudflare", workerName: "state-pr-9" } },
    ]) {
      const ctx = makeApplyContext({ ctx: { settings: () => ({ ...base, ...change }) } });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      nothingRead(ctx);
    }
  });
});

describe("the recorded repository and the checkout", () => {
  test("no record in the bucket, or a record for another repository, refuses", async () => {
    cover("repository: no record", "repository: another repository");
    const none = makeApplyContext({ ctx: { recordedRepository: async () => undefined } });
    expect((await run(GOOD, none)).exit).toBe(3);
    const other = makeApplyContext({
      ctx: {
        recordedRepository: async () => ({
          repository: "someone/else",
          remote: "https://github.com/someone/else",
        }),
      },
    });
    expect((await run(GOOD, other)).exit).toBe(3);
    for (const ctx of [none, other]) {
      expect(ctx.log).not.toContain("install");
      expect(lockObject(ctx)).toBeUndefined();
    }
  });

  test("a checkout that is refused stops with exit 3 and takes no lock", async () => {
    cover("repository: refused checkout");
    const ctx = makeApplyContext({
      ctx: {
        checkoutForApply: () => {
          throw new Stop("the tree has uncommitted changes (a.txt)");
        },
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(stopLine(ctx)).toContain("uncommitted");
    expect(lockObject(ctx)).toBeUndefined();
    expect(ctx.log.filter((entry) => entry.startsWith("plan"))).toEqual([]);
    expect(ctx.log.at(-1)).toBe("removeFolder");
  });
});

describe("install", () => {
  test("the lockfile is installed frozen after the clone and before the plan", async () => {
    const ok = makeApplyContext({ plans: [PLAN, stackPlan([NOOP])] });
    await run(GOOD, ok);
    expect(ok.log.indexOf("install")).toBeGreaterThan(
      ok.log.findIndex((entry) => entry.startsWith("clone")),
    );
    expect(ok.log.indexOf("install")).toBeLessThan(ok.log.indexOf("plan:prod"));
  });

  test("an install that fails refuses before any plan", async () => {
    const ctx = makeApplyContext({ ctx: { installFrozen: async () => false } });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(ctx.log.filter((entry) => entry.startsWith("plan"))).toEqual([]);
    expect(ctx.log.at(-1)).toBe("removeFolder");
  });
});

describe("the fresh clone", () => {
  test("the clone is removed after a failed clone, a missing guard and a failed engine", async () => {
    for (const ctxOverrides of [
      {
        cloneRemote: () => {
          throw new Stop("git could not fetch main");
        },
      },
      { hasEntry: () => false },
      {
        confirmClone: () => {
          throw new Stop("moved");
        },
      },
    ]) {
      const ctx = makeApplyContext({ ctx: ctxOverrides });
      expect((await run(GOOD, ctx)).exit).toBe(3);
      expect(ctx.log.at(-1)).toBe("removeFolder");
      expect(ctx.log.filter((entry) => entry.startsWith("plan"))).toEqual([]);
    }
  });

  test("a remote form the guard will not clone from is refused before anything is made", async () => {
    const ctx = makeApplyContext({
      ctx: { remoteProblem: () => "not a form this command clones" },
    });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(stopLine(ctx)).toContain("not a form");
    expect(ctx.log).not.toContain("tempFolder");
  });

  test("the person's checkout is told apart in a note and never used", async () => {
    const ctx = makeApplyContext({
      plans: [PLAN, stackPlan([NOOP])],
      ctx: { checkoutNote: () => "your checkout is at abc, not main def" },
    });
    expect((await run(GOOD, ctx)).exit).toBe(0);
    expect(ctx.errors).toContain("NOTE: your checkout is at abc, not main def");
  });

  test("backend: local is refused for the guarded apply, naming the shared store", async () => {
    const base = makeApplyContext().settings();
    const ctx = makeApplyContext({
      ctx: { settings: () => ({ ...base, stateStore: { ...base.stateStore, backend: "local" } }) },
    });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(stopLine(ctx)).toMatch(/backend is local.*shared store/);
    expect(ctx.log).not.toContain("tempFolder");
  });

  test("backend: local in the clone's own settings is refused before the engine plans, whatever the person's checkout said", async () => {
    const ctx = makeApplyContext();
    const person = ctx.settings;
    const runEngine = ctx.runEngine;
    ctx.runEngine = async (params) => {
      ctx.settings = () => ({ ...person(), stateStore: { backend: "local" } });
      return runEngine(params);
    };
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(stopLine(ctx)).toMatch(/backend is local.*shared store/);
    expect(ctx.log.filter((entry) => entry.startsWith("plan"))).toEqual([]);
    expect(ctx.log).not.toContain("apply");
    expect(ctx.log.at(-1)).toBe("removeFolder");
  });

  test("a signal while the clone is made removes the folder and leaves; none is handled after the engine starts", async () => {
    const signals = fakeSignals();
    let release;
    const ctx = makeApplyContext({
      signals,
      ctx: {
        installFrozen: () =>
          new Promise((resolve) => {
            ctx.log.push("install");
            release = () => resolve(true);
          }),
      },
    });
    const running = run(GOOD, ctx);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(signals.count()).toBe(3);
    signals.emit("SIGTERM");
    expect(ctx.log).toContain("removeFolder");
    expect(ctx.log).toContain("exit:3");
    expect(ctx.errors.join("\n")).toMatch(/^STOP: SIGTERM while the clone was being made/m);
    release();
    await running;
    expect(signals.count()).toBe(0);
  });

  test("a stack file that read other state store settings stops the apply", async () => {
    const plans = [stackPlan([CREATE]), stackPlan([NOOP])];
    const engine = fakeEngine({ plans, log: [] });
    const ctx = makeApplyContext({
      engine: {
        ...engine,
        plan: async (options) => ({
          ...(await engine.plan(options)),
          stackSettings: { stateStore: { backend: "local" } },
        }),
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(3);
    expect(stopLine(ctx)).toContain("different state store settings");
    expect(ctx.log).not.toContain("apply");
  });

  test("the lock is the same object in the same bucket as before: one key per stack and stage", async () => {
    let held;
    const ctx = makeApplyContext({
      plans: [PLAN, stackPlan([NOOP])],
      engineOptions: {
        onApply: () => (held = Object.keys(Object.fromEntries(ctx.bucket.objects))),
      },
    });
    expect((await run(GOOD, ctx)).exit).toBe(0);
    expect(held.filter((key) => key.startsWith("locks/"))).toEqual([lockKey("demo-app", "prod")]);
  });
});

describe("no secret leaves memory", () => {
  test("with a sentinel token, nothing printed, exported or locked holds it or its SHA-256", async () => {
    const ctx = makeApplyContext({ plans: [PLAN, stackPlan([NOOP])] });
    await run(GOOD, ctx);
    const everything = [
      ctx.output.join("\n"),
      ctx.errors.join("\n"),
      ...[...ctx.bucket.objects.entries()].map(
        ([key, object]) => `${key}\n${object.body}\n${JSON.stringify(object.metadata)}`,
      ),
      JSON.stringify(ctx.bucket.calls),
    ].join("\n");
    expect(everything).not.toContain(TOKEN);
    expect(everything).not.toContain(sha(TOKEN));
  });
});

test("every refusal in the design note's tables has a case in this file", () => {
  const required = [
    "code: malformed",
    "plan: a valid code for another plan",
    "plan: the code from another stage",
    "plan: the code from another commit",
    "plan: the code from another account",
    "plan: the code from another tool version",
    "plan: changed between plan and apply",
    "plan: unhashable",
    "destroy: without the flag",
    "destroy: flag without destroys",
    "confirmation: not typed",
    "export: put fails",
    "state: no export bucket",
    "state: store missing or outdated",
    "apply: fails after the export",
    "re-plan: not empty",
    "re-plan: fails",
    "lock: not released",
    "lock: not ours on release",
    "lock: lost during apply",
    "lock: concurrent apply",
    "lock: stale",
    "signal: before apply",
    "signal: second",
    "signal: during apply",
    "signal: only own lock",
    "environment: CI set",
    "environment: agent markers",
    "environment: no terminal",
    "environment: global key",
    "environment: another account",
    "environment: malformed account id",
    "environment: tool mismatch",
    "names: pr segment",
    "repository: no record",
    "repository: another repository",
    "repository: refused checkout",
  ];
  expect(required.filter((name) => !covered.has(name))).toEqual([]);
});
