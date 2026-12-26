// The fixed list of stacks the guarded commands may touch: the app (root, origin/main) and the
// reference site (apps/reference, origin/release). Nothing in the branch can add one.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { withoutSignInSettings } from "./sync-create-app-template.mjs";
import { makeContext } from "./infra.mjs";
import { runApply } from "./infra-apply.mjs";
import { cloneBranch, confirmCheckout, makeGit } from "./infra-git.mjs";
import { runDrift, runPlan, runPlanFromClone } from "./infra-plan.mjs";
import {
  STACKS,
  STACK_KEYS,
  stackEntry,
  stackFlagFor,
  stackKeysFor,
  stackNameProblem,
  stateStoreProblem,
  takeStackFlag,
} from "./infra-stacks.mjs";
import { runUnlock } from "./infra-unlock.mjs";
import { accountProblem, Usage } from "./infra-guard.mjs";
import { planCode, planDocument } from "./plan-code.mjs";
import { stateStoreHash } from "./infra-plan.mjs";
import {
  ACCOUNT,
  COMMIT,
  CREATE,
  NOOP,
  STORE,
  TOOLS,
  codeFor,
  fakeEngine,
  fakeSignals,
  makeApplyContext,
  stackPlan,
} from "./infra-test-kit.mjs";

const REFERENCE_NAME = "secretcity-dev-kit-reference";

describe("the list", () => {
  test("holds exactly the app and the reference site, and cannot be changed", () => {
    expect(STACK_KEYS).toEqual(["app", "reference"]);
    expect(STACKS.app).toMatchObject({ folder: ".", branch: "main" });
    expect(STACKS.reference).toMatchObject({
      folder: "apps/reference",
      branch: "release",
      fixedName: REFERENCE_NAME,
    });
    expect(Object.isFrozen(STACKS)).toBe(true);
    expect(Object.isFrozen(STACKS.reference)).toBe(true);
    expect(() => {
      "use strict";
      STACKS.extra = { folder: "apps/other" };
    }).toThrow();
  });

  test("--stack takes only a key from the list, once", () => {
    expect(takeStackFlag([]).stack.key).toBe("app");
    expect(takeStackFlag(["ABCD", "--stack", "reference"])).toMatchObject({
      stack: { key: "reference" },
      rest: ["ABCD"],
    });
    for (const bad of [
      "",
      "other",
      "Reference",
      "reference ",
      "../x",
      "apps/reference",
      "__proto__",
      "constructor",
      "toString",
    ]) {
      expect(() => stackEntry(bad), bad).toThrow(Usage);
      expect(() => takeStackFlag(["--stack", bad]), bad).toThrow(Usage);
    }
    expect(() => takeStackFlag(["--stack"])).toThrow(Usage);
    expect(() => takeStackFlag(["--stack", "app", "--stack", "app"])).toThrow(Usage);
  });

  test("a command line names the stack only when it is not the app", () => {
    expect(stackFlagFor(STACKS.app)).toBe("");
    expect(stackFlagFor(STACKS.reference)).toBe(" --stack reference");
  });
});

describe("the plan code binds the stack name and its folder", () => {
  const input = {
    stack: REFERENCE_NAME,
    stage: "prod",
    commit: COMMIT,
    account: ACCOUNT,
    stateStore: stateStoreHash(STORE),
    tools: TOOLS,
    plan: planDocument(stackPlan([CREATE])),
  };

  test("the app's codes keep their first design values", () => {
    expect(planCode({ ...input, stack: "demo-app", plan: planDocument(stackPlan([NOOP])) })).toBe(
      planCode({ ...input, stack: "demo-app", folder: ".", plan: planDocument(stackPlan([NOOP])) }),
    );
  });

  test("another folder, or another stack name, is another code", () => {
    const here = planCode({ ...input, folder: "apps/reference" });
    expect(planCode({ ...input, folder: "." })).not.toBe(here);
    expect(planCode({ ...input, folder: "apps/other" })).not.toBe(here);
    expect(planCode({ ...input, folder: "apps/reference", stack: "demo-app" })).not.toBe(here);
  });

  test("a folder that leaves the repository cannot be hashed", () => {
    for (const folder of ["", "/etc", "../x", "apps/../../x"]) {
      expect(() => planCode({ ...input, folder }), folder).toThrow();
    }
  });
});

describe("the stack file's own name", () => {
  test("a file that names another stack is refused", () => {
    expect(
      stackNameProblem({ stack: { name: REFERENCE_NAME } }, REFERENCE_NAME, "apps/reference"),
    ).toBeUndefined();
    expect(
      stackNameProblem({ stack: { name: "demo-app" } }, REFERENCE_NAME, "apps/reference"),
    ).toMatch(/names its stack "demo-app"/);
    expect(stackNameProblem({}, REFERENCE_NAME, "apps/reference")).toMatch(
      /names its stack nothing/,
    );
    expect(stackNameProblem({ stack: { name: 7 } }, REFERENCE_NAME, "apps/reference")).toMatch(
      /names its stack nothing/,
    );
  });
});

describe("the reference stack through plan and apply", () => {
  const settings = {
    stack: REFERENCE_NAME,
    stackKey: "reference",
    folder: "apps/reference",
    branch: "release",
    stateStore: STORE,
    repository: "acme/demo-app",
    pinnedAccount: createHash("sha256").update(ACCOUNT).digest("hex"),
    accountId: ACCOUNT,
    tools: { installed: { ...TOOLS }, catalog: { ...TOOLS } },
  };
  const plan = stackPlan([CREATE]);
  plan.stack.name = REFERENCE_NAME;
  const code = planCode({
    stack: REFERENCE_NAME,
    stage: "prod",
    folder: "apps/reference",
    commit: COMMIT,
    account: ACCOUNT,
    stateStore: stateStoreHash(STORE),
    tools: TOOLS,
    plan: planDocument(plan),
  });
  const reference = (extra = {}) => {
    const done = stackPlan([NOOP]);
    done.stack.name = REFERENCE_NAME;
    return makeApplyContext({ plans: [plan, done], ctx: { settings: () => settings, ...extra } });
  };

  test("the reference pin cannot be a raw account or be used for the app", () => {
    const fromEnvironment = ACCOUNT;
    const digest = settings.pinnedAccount;
    expect(
      accountProblem({ stackKey: "reference", pinned: digest, fromEnvironment }),
    ).toBeUndefined();
    expect(accountProblem({ stackKey: "app", pinned: digest, fromEnvironment })).toBeDefined();
    for (const pinned of [undefined, "", ACCOUNT, digest.toUpperCase(), "z".repeat(64)]) {
      expect(accountProblem({ stackKey: "reference", pinned, fromEnvironment })).toMatch(
        /reference/,
      );
    }
  });

  test("plan and drift reject the wrong site account before reading its repository record", async () => {
    for (const pinnedAccount of [undefined, "", ACCOUNT, "0".repeat(64)]) {
      for (const command of ["plan", "drift"]) {
        let lookups = 0;
        const ctx = reference({
          settings: () => ({ ...settings, pinnedAccount }),
          recordedRepository: async () => {
            lookups++;
            throw new Error("unexpected repository lookup");
          },
        });
        await expect(runPlanFromClone([], ctx, command)).rejects.toThrow(/reference/);
        expect(lookups).toBe(0);
        expect(ctx.log).toEqual([]);
        expect(ctx.bucket.calls).toEqual([]);
        await expect(runDrift([], ctx)).rejects.toThrow(/reference/);
      }
    }
  });

  test("wrong reference account refuses plan, apply and unlock before writes", async () => {
    const mismatch = { ...settings, accountId: "f".repeat(32) };
    const ctx = reference({
      settings: () => mismatch,
      checkout: () => ({ commit: COMMIT, label: "origin/release" }),
    });
    await expect(runPlan([], ctx)).rejects.toThrow(/reference/);
    await expect(runApply([code], ctx)).rejects.toThrow(/reference/);
    await expect(runUnlock(["0".repeat(32)], ctx)).rejects.toThrow(/reference/);
    expect(ctx.log).not.toContain("apply");
    expect(ctx.bucket.objects.size).toBe(0);
  });

  test("an apply names origin/release, passes the branch to the checkout and locks under the stack's own name", async () => {
    const asked = [];
    const ctx = reference({
      checkoutForApply: (remote, branch) => {
        asked.push(branch);
        return { commit: COMMIT };
      },
    });
    expect(await runApply([code], ctx)).toBe(0);
    expect(asked).toEqual(["release"]);
    expect(ctx.log).toContain("clone:https://github.com/acme/demo-app:release");
    expect(ctx.output).toContain(`commit      ${COMMIT}  (origin/release)`);
    expect(
      [...ctx.bucket.objects.keys()].some((key) => key.startsWith(`state/${REFERENCE_NAME}/prod/`)),
    ).toBe(true);
    expect(ctx.bucket.objects.has(`locks/${REFERENCE_NAME}/prod.json`)).toBe(false);
  });

  test("the app's code for the same plan is refused by the reference stack", async () => {
    const appCode = planCode({
      stack: REFERENCE_NAME,
      stage: "prod",
      commit: COMMIT,
      account: ACCOUNT,
      stateStore: stateStoreHash(STORE),
      tools: TOOLS,
      plan: planDocument(plan),
    });
    const ctx = reference();
    expect(await runApply([appCode], ctx)).toBe(3);
    expect(ctx.log).not.toContain("apply");
  });

  test("a stack file that renames its stack is refused before anything is exported", async () => {
    const renamed = stackPlan([CREATE]);
    renamed.stack.name = "demo-app";
    const ctx = makeApplyContext({ plans: [renamed], ctx: { settings: () => settings } });
    expect(await runApply([code], ctx)).toBe(3);
    expect(ctx.errors.join("\n")).toMatch(/names its stack "demo-app"/);
    expect(ctx.log).not.toContain("apply");
    expect([...ctx.bucket.objects.keys()].filter((key) => key.startsWith("state/"))).toEqual([]);
  });

  test("the plan prints the stack flag in the apply line and the same code", async () => {
    const ctx = makeApplyContext({
      plans: [plan],
      ctx: {
        settings: () => settings,
        checkout: () => ({ commit: COMMIT, label: "origin/release" }),
      },
    });
    const exit = await runPlan([], ctx);
    expect(exit).toBe(0);
    expect(ctx.output).toContain(`PLAN CODE: ${code}`);
    expect(
      ctx.output.some((line) => line.endsWith(`vp run infra:apply -- ${code} --stack reference`)),
    ).toBe(true);
  });
});

describe("ALCHEMY_DEV", () => {
  test("an apply refuses when it is set at all, even empty or false, before anything is read", async () => {
    for (const value of ["1", "true", "false", "", "0"]) {
      const ctx = makeApplyContext({ ctx: { env: { PATH: "/usr/bin", ALCHEMY_DEV: value } } });
      const code = planCode({
        stack: "demo-app",
        stage: "prod",
        commit: COMMIT,
        account: ACCOUNT,
        stateStore: stateStoreHash(STORE),
        tools: TOOLS,
        plan: planDocument(stackPlan([CREATE])),
      });
      await expect(runApply([code], ctx), value).rejects.toThrow(/ALCHEMY_DEV/);
      expect(ctx.log).toEqual([]);
      expect(ctx.bucket.calls).toEqual([]);
    }
    void fakeSignals;
  });
});

describe("KIT_PREVIEW_OWNER", () => {
  test("an apply refuses when it is set, before anything is read", async () => {
    for (const value of ["github:1#1", "x", " "]) {
      const ctx = makeApplyContext({
        ctx: { env: { PATH: "/usr/bin", KIT_PREVIEW_OWNER: value } },
      });
      const code = planCode({
        stack: "demo-app",
        stage: "prod",
        commit: COMMIT,
        account: ACCOUNT,
        stateStore: stateStoreHash(STORE),
        tools: TOOLS,
        plan: planDocument(stackPlan([CREATE])),
      });
      await expect(runApply([code], ctx), value).rejects.toThrow(/KIT_PREVIEW_OWNER/);
      expect(ctx.log).toEqual([]);
      expect(ctx.bucket.calls).toEqual([]);
    }
  });
});

describe("KIT_PREVIEW_OWNER and the read-only commands", () => {
  test("plan, drift and the clone launcher refuse it before anything is read or planned", async () => {
    for (const run of [
      (ctx) => runPlan([], ctx),
      (ctx) => runDrift([], ctx),
      (ctx) => runPlanFromClone([], ctx, "plan"),
      (ctx) => runPlanFromClone([], ctx, "drift"),
    ]) {
      const ctx = makeApplyContext({
        plans: [stackPlan([NOOP])],
        ctx: { env: { PATH: "/usr/bin", KIT_PREVIEW_OWNER: "github:1#1" } },
      });
      await expect(run(ctx)).rejects.toThrow(/KIT_PREVIEW_OWNER/);
      expect(ctx.log).toEqual([]);
      expect(ctx.bucket.calls).toEqual([]);
    }
  });
  test("an empty value is not a Preview run", async () => {
    const ctx = makeApplyContext({
      plans: [stackPlan([NOOP])],
      ctx: { env: { PATH: "/usr/bin", KIT_PREVIEW_OWNER: "" } },
    });
    await expect(runPlan([], ctx)).resolves.toBe(0);
  });
});

describe("the branch the clone is made from", () => {
  const roots = [];
  afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
  const env = {
    PATH: process.env.PATH,
    HOME: tmpdir(),
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.test",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.test",
  };
  const sh = (cwd, ...args) => {
    const result = spawnSync("git", args, {
      cwd,
      env: { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
      encoding: "utf8",
    });
    if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  /** A remote with main one commit ahead of release. */
  const remote = () => {
    const base = mkdtempSync(join(tmpdir(), "infra-stacks-"));
    roots.push(base);
    const bare = join(base, "remote.git");
    const work = join(base, "work");
    mkdirSync(work);
    sh(base, "init", "--bare", "-b", "main", bare);
    sh(work, "init", "-b", "main");
    writeFileSync(join(work, "a.txt"), "one\n");
    sh(work, "add", "-A");
    sh(work, "commit", "-m", "first");
    sh(work, "remote", "add", "origin", bare);
    sh(work, "branch", "release");
    const release = sh(work, "rev-parse", "HEAD");
    writeFileSync(join(work, "a.txt"), "two\n");
    sh(work, "commit", "-am", "second");
    sh(work, "push", "origin", "main", "release");
    return { base, bare, release, main: sh(work, "rev-parse", "HEAD") };
  };
  const clone = (r, branch) => {
    const folder = mkdtempSync(join(tmpdir(), "infra-stacks-clone-"));
    roots.push(folder);
    const git = makeGit(folder, { env, allowLocalRemotes: true });
    return { folder, git, result: () => cloneBranch({ git, remote: r.bare, branch, folder }) };
  };

  test("the reference stack is cloned at the tip of release, the app at the tip of main", () => {
    const r = remote();
    expect(clone(r, "release").result().commit).toBe(r.release);
    expect(clone(r, "main").result().commit).toBe(r.main);
  });

  test("a branch that does not exist on the remote cannot be cloned", () => {
    const r = remote();
    expect(() => clone(r, "nope").result()).toThrow(/could not fetch nope/);
  });

  test("a branch that moved after the clone is not the tip any more", () => {
    const r = remote();
    const c = clone(r, "release");
    c.result();
    sh(join(r.base, "work"), "push", "origin", `${r.main}:refs/heads/release`);
    expect(() =>
      confirmCheckout({ git: c.git, remote: r.bare, branch: "release", expectedCommit: r.release }),
    ).toThrow(/moved while this ran/);
  });
});

describe("the stacks a copy offers", () => {
  test("a copy without apps/reference/alchemy.run.ts lists only the app", () => {
    const base = mkdtempSync(join(tmpdir(), "infra-stacks-copy-"));
    try {
      expect(stackKeysFor(`${base}/`)).toEqual(["app"]);
      expect(() => takeStackFlag(["--stack", "reference"], `${base}/`)).toThrow(
        /must be one of: app$/,
      );
      mkdirSync(join(base, "apps", "reference"), { recursive: true });
      writeFileSync(join(base, "apps", "reference", "alchemy.run.ts"), "");
      expect(stackKeysFor(`${base}/`)).toEqual(["app", "reference"]);
      expect(takeStackFlag(["--stack", "reference"], `${base}/`).stack.key).toBe("reference");
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe("the account inputs a plan needs, per stack", () => {
  const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
  const contextFor = (stack, requests, pin = "") => {
    const files = {
      [`${repoRoot}apps/reference/production-account.sha256`]: pin,
      [`${repoRoot}service.yaml`]: withoutSignInSettings(
        readFileSync(join(repoRoot, "service.yaml"), "utf8"),
      ),
      [`${repoRoot}.env`]: `CLOUDFLARE_API_TOKEN=${"p".repeat(40)}\nCLOUDFLARE_ACCOUNT_ID=${"0".repeat(32)}\n`,
    };
    return makeContext({
      command: "plan",
      env: { PATH: "/usr/bin", CI: "true" },
      base: repoRoot,
      stack,
      overrides: {
        readText: (path) => files[path],
        out: () => {},
        err: () => {},
        fetchImpl: async (url) => {
          requests.push(String(url));
          return String(url).endsWith("/workers/subdomain")
            ? new Response(JSON.stringify({ success: true, result: { subdomain: "acme" } }))
            : new Response(JSON.stringify({ success: false, errors: [] }), { status: 403 });
        },
      },
    });
  };
  const keepEnvironment = () => {
    const before = { ...process.env };
    return () => {
      for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
      Object.assign(process.env, before);
    };
  };

  test("the site uses its own reviewed pin and never takes the app pin", () => {
    const digest = createHash("sha256").update("0".repeat(32)).digest("hex");
    expect(contextFor(STACKS.reference, [], digest + "\n").settings().pinnedAccount).toBe(digest);
    expect(contextFor(STACKS.reference, []).settings().pinnedAccount).toBe("");
    expect(contextFor(STACKS.app, [], digest).settings().pinnedAccount).toBe("");
  });

  test("the reference stack plans without any Access value and never asks for one", async () => {
    const restore = keepEnvironment();
    try {
      const requests = [];
      const result = await contextFor(STACKS.reference, requests).inputs();
      expect(result.reasons).toEqual([]);
      expect(requests.some((url) => url.includes("/access/"))).toBe(false);
      expect(process.env.KIT_LOGIN_METHOD_ID).toBeUndefined();
    } finally {
      restore();
    }
  });

  test("the app stack still refuses without them", async () => {
    const restore = keepEnvironment();
    try {
      const requests = [];
      const result = await contextFor(STACKS.app, requests).inputs();
      expect(result.reasons.join("\n")).toMatch(/access\.teamDomain is empty/);
      expect(result.reasons.join("\n")).toMatch(/access\.adminEmails is empty/);
      expect(requests.some((url) => url.includes("/access/"))).toBe(true);
    } finally {
      restore();
    }
  });

  test("each stack reads its own repository record", async () => {
    for (const [stack, key] of [
      [STACKS.app, /^meta\/repository\/.+\.json$/],
      [STACKS.reference, /^meta\/repository\/secretcity-dev-kit-reference\.json$/],
    ]) {
      const keys = [];
      const bucket = {
        get: async (name) => {
          keys.push(name);
          return { exists: false, status: 404 };
        },
        put: async () => ({ ok: false, status: 500 }),
        head: async () => ({ exists: false, status: 404 }),
        delete: async () => ({ ok: false, status: 500 }),
      };
      const files = {
        [`${repoRoot}service.yaml`]: readFileSync(join(repoRoot, "service.yaml"), "utf8"),
        [`${repoRoot}.env`]: `CLOUDFLARE_API_TOKEN=${"p".repeat(40)}\nCLOUDFLARE_ACCOUNT_ID=${"0".repeat(32)}\n`,
      };
      const ctx = makeContext({
        command: "apply",
        env: { PATH: "/usr/bin" },
        base: repoRoot,
        stack,
        overrides: { readText: (path) => files[path], bucket, out: () => {}, err: () => {} },
      });
      await ctx.recordedRepository();
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatch(key);
    }
  });
});

describe("the stack file's report of the state store it read", () => {
  test("a stack file that exports no stackSettings is refused, naming the export", () => {
    for (const missing of [undefined, null, "x"]) {
      expect(stateStoreProblem(missing, STORE)).toMatch(/does not export `stackSettings`/);
    }
  });

  test("the raw service.yaml mapping and the settings with defaults filled in mean the same", () => {
    const filled = { backend: "cloudflare", workerName: "alchemy-state-store" };
    expect(stateStoreProblem({}, filled)).toBeUndefined();
    expect(stateStoreProblem({ workerName: "alchemy-state-store" }, filled)).toBeUndefined();
    expect(stateStoreProblem({ backend: "local" }, { backend: "local" })).toBeUndefined();
    expect(stateStoreProblem({ workerName: "other" }, filled)).toMatch(/different state store/);
    expect(stateStoreProblem({ domain: "s.example.com" }, filled)).toMatch(/different state store/);
    expect(stateStoreProblem({ backend: "local" }, filled)).toMatch(/different state store/);
  });

  test("plan, drift and apply each refuse a stack file that exports nothing", async () => {
    const engineWithout = () => {
      const engine = fakeEngine({ plans: [stackPlan([CREATE]), stackPlan([NOOP])], log: [] });
      return {
        ...engine,
        plan: async (options) => ({ ...(await engine.plan(options)), stackSettings: undefined }),
      };
    };
    const forPlan = makeApplyContext({ engine: engineWithout() });
    await expect(runPlan([], forPlan)).rejects.toThrow(/does not export `stackSettings`/);
    const forDrift = makeApplyContext({ engine: engineWithout() });
    await expect(runDrift([], forDrift)).rejects.toThrow(/does not export `stackSettings`/);
    const forApply = makeApplyContext({ engine: engineWithout() });
    expect(await runApply([codeFor(stackPlan([CREATE]))], forApply)).toBe(3);
    expect(forApply.errors.join("\n")).toMatch(/does not export `stackSettings`/);
    expect(forApply.log).not.toContain("apply");
  });
});
