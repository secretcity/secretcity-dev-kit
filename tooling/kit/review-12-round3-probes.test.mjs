// Round 3 review probes for the guarded production apply (pull request 12, head 6877d7e).
// The commander's rulings for round 3 are the contract: the guarded plan, apply and drift run from
// a fresh clone that is removed on every exit, `backend: local` is refused, the person's checkout
// supplies only the plan code, the typed answers and settings, and no part-way failure leaves the
// lock held. A failing test is a finding in the round 3 verification report. Everything runs
// against fakes, temporary git repositories and local processes; nothing reaches a Cloudflare account.
import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { runApply, runApplyEngine } from "./infra-apply.mjs";
import { ancestorModulesProblem } from "./clone-folder.mjs";
import { childChannel } from "./infra-child.mjs";
import { checkoutNote, cleanGitEnvironment, cloneBranch, makeGit } from "./infra-git.mjs";
import { parseApplyArguments, parsePlanArguments, parseUnlockArguments } from "./infra-guard.mjs";
import { lockKey } from "./infra-lock.mjs";
import { runPlanFromClone } from "./infra-plan.mjs";
import { takeStackFlag } from "./infra-stacks.mjs";
import { makeContext } from "./infra.mjs";
import {
  CREATE,
  NOOP,
  STACK,
  codeFor,
  fakeEngine,
  makeApplyContext,
  stackPlan,
} from "./infra-test-kit.mjs";

const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const folder = (name) => {
  const made = mkdtempSync(join(tmpdir(), `probe12r3-${name}-`));
  roots.push(made);
  return made;
};
const gitEnv = {
  PATH: process.env.PATH,
  HOME: tmpdir(),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.test",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.test",
};
function sh(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
const REVIEWED = "export default 'reviewed';\n";
const SWAPPED = "export default 'not reviewed';\n";

/** A bare remote with one commit on main, and a clone of it where the person works. */
function repos() {
  const base = folder("repos");
  const seed = join(base, "seed");
  const remote = join(base, "remote.git");
  const work = join(base, "work");
  mkdirSync(seed);
  sh(base, "init", "--bare", "-b", "main", remote);
  sh(seed, "init", "-b", "main");
  writeFileSync(join(seed, "alchemy.run.ts"), REVIEWED);
  sh(seed, "add", "-A");
  sh(seed, "commit", "-m", "main");
  sh(seed, "push", remote, "main");
  sh(base, "clone", "-q", remote, work);
  return { base, remote, work, commit: sh(work, "rev-parse", "HEAD") };
}

/** Runs a command half; a thrown Stop or Usage becomes its exit code, as `main` does. */
async function outcome(run) {
  try {
    return { exit: await run() };
  } catch (error) {
    if (error?.name === "Stop" || error?.name === "Usage")
      return { exit: error.exit, stop: error.message };
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// 1. Ruling 4: `backend: local` is refused for the guarded plan, apply and drift. The engine runs
//    from the clone and reads the clone's own service.yaml; the person's checkout may say otherwise
//    (an older checkout, or one edited by hand). The refusal must hold for the settings that run.
// ---------------------------------------------------------------------------------------------
describe("probe: backend local in the clone's service.yaml (the checkout says the shared store)", () => {
  /** A context whose engine half reads `backend: local`, as main's service.yaml says, while the person's half reads the shared store. */
  const contextWithLocalMain = (plans) => {
    const log = [];
    const engine = fakeEngine({ plans, log });
    const ctx = makeApplyContext({
      plans,
      engine: {
        ...engine,
        // The stack file reads the same (clone's) service.yaml, so it reports local too.
        plan: async (options) => ({
          ...(await engine.plan(options)),
          stackSettings: { stackName: STACK, stateStore: { backend: "local" } },
        }),
      },
    });
    const personSettings = ctx.settings;
    const cloneSettings = () => ({ ...personSettings(), stateStore: { backend: "local" } });
    const runEngine = ctx.runEngine;
    ctx.runEngine = async (options) => {
      ctx.settings = cloneSettings;
      return runEngine(options);
    };
    return { ctx, log };
  };

  test("infra:apply refuses before it plans or applies", async () => {
    const plan = stackPlan([CREATE]);
    const { ctx, log } = contextWithLocalMain([plan, stackPlan([NOOP])]);
    const code = codeFor(plan, { stateStore: { backend: "local" } });
    const result = await outcome(() => runApply([code], ctx));
    expect(
      log,
      "the engine applied with state kept in a folder that is deleted afterwards",
    ).not.toContain("apply");
    expect(result.exit).toBe(3);
  });

  test("infra:plan prints no plan code", async () => {
    const { ctx } = contextWithLocalMain([stackPlan([CREATE])]);
    const result = await outcome(() => runPlanFromClone([], ctx, "plan"));
    expect(ctx.output.filter((line) => line.startsWith("PLAN CODE: "))).toEqual([]);
    expect(result.exit).toBe(3);
  });

  test("infra:drift refuses instead of comparing against empty local state", async () => {
    const { ctx } = contextWithLocalMain([stackPlan([NOOP])]);
    const result = await outcome(() => runPlanFromClone([], ctx, "drift"));
    expect(result.exit).toBe(3);
  });
});

// ---------------------------------------------------------------------------------------------
// 2. Ruling 1: the temporary folder is removed on every exit, including a failure. Ctrl-C during
//    the clone or the frozen install is an exit. The parent installs no signal handler until the
//    engine starts, so the `finally` that removes the folder does not run.
// ---------------------------------------------------------------------------------------------
describe("probe: the clone folder is removed when the person presses Ctrl-C during the install", () => {
  const INFRA = pathToFileURL(fileURLToPath(new URL("./infra.mjs", import.meta.url))).href;
  const CLONE = pathToFileURL(fileURLToPath(new URL("./infra-clone.mjs", import.meta.url))).href;
  for (const signal of ["SIGINT", "SIGTERM"]) {
    test(`${signal} while vp install runs leaves no kit-infra- folder behind`, async () => {
      // The clone's cache folder must have no node_modules above it (ruling for round 4).
      const temp = mkdtempSync(
        join(
          ancestorModulesProblem(join(tmpdir(), "x", "y")) === undefined ? tmpdir() : "/tmp",
          `probe12r3-tmp-${signal}-`,
        ),
      );
      roots.push(temp);
      const base = `${folder("base")}/`;
      // The real installFrozen is a spawnSync of vp; this one is a spawnSync of sleep.
      const program = `
        import { writeSync } from "node:fs";
        import { spawnSync } from "node:child_process";
        const { makeContext } = await import(${JSON.stringify(INFRA)});
        const { launchInClone } = await import(${JSON.stringify(CLONE)});
        const ctx = makeContext({ command: "apply", base: ${JSON.stringify(base)}, overrides: {
          out: () => {}, err: () => {},
          cloneRemote: () => ({ commit: "a".repeat(40) }),
          checkoutNote: () => undefined,
          hasEntry: () => true,
          installFrozen: async () => { writeSync(2, "installing\\n"); return spawnSync("sleep", ["4"]).status === 0; },
          confirmClone: () => {},
          runEngine: async () => 0,
        } });
        await launchInClone(ctx, { command: "apply", args: [],
          settings: { stateStore: { backend: "cloudflare" }, repository: "acme/demo-app", branch: "main", stackKey: "app" },
          record: { repository: "acme/demo-app", remote: "https://github.com/acme/demo-app" } });
      `;
      const child = spawn(process.execPath, ["--input-type=module", "-e", program], {
        // The clone goes under the user's cache folder (ruling for round 4), not the temp folder.
        env: { ...process.env, XDG_CACHE_HOME: temp },
        stdio: ["ignore", "ignore", "pipe"],
      });
      let stderr = "";
      await new Promise((resolve, reject) => {
        child.stderr.on("data", (chunk) => {
          stderr += chunk;
          if (stderr.includes("installing")) resolve();
        });
        child.on("exit", () => reject(new Error(`the fixture ended early: ${stderr}`)));
      });
      const cloneFolders = () => {
        try {
          return readdirSync(join(temp, "secretcity-kit")).filter((name) =>
            name.startsWith("kit-infra-"),
          );
        } catch {
          return [];
        }
      };
      expect(cloneFolders()).toHaveLength(1);
      child.kill(signal);
      await new Promise((resolve) => child.on("exit", resolve));
      expect(cloneFolders()).toEqual([]);
    }, 60_000);
  }
});

// ---------------------------------------------------------------------------------------------
// 3. "Does a failure part-way leave the lock held?" The engine asks the stage name through the
//    parent. If the parent goes (killed, or crashed) while the engine waits, the engine must stop
//    and release the lock. Otherwise it waits for ever, and its heartbeat keeps the lock fresh, so
//    infra:unlock refuses it as live.
// ---------------------------------------------------------------------------------------------
describe("probe: the parent goes away while the engine waits for the typed stage name", () => {
  test("the engine stops and releases the lock", async () => {
    const proc = new EventEmitter();
    proc.send = () => {};
    const channel = childChannel(proc);
    const plan = stackPlan([CREATE]);
    const ctx = makeApplyContext({
      plans: [plan, stackPlan([NOOP])],
      ctx: {
        ask: (question, options) => {
          // Node emits "disconnect" on the child's process object when the IPC channel closes.
          setTimeout(() => proc.emit("disconnect"), 10);
          return channel.ask(question, options);
        },
      },
    });
    const result = await Promise.race([
      runApplyEngine({ code: codeFor(plan), allowDestroy: false, stage: "prod" }, ctx).then(
        (exit) => ({ exit }),
      ),
      new Promise((resolve) => setTimeout(() => resolve({ hung: true }), 3000)),
    ]);
    expect(result, "the engine is still waiting for an answer that cannot come").not.toEqual({
      hung: true,
    });
    expect(ctx.bucket.objects.has(lockKey(STACK, "prod"))).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Ruling 2: nothing from the person's git configuration or git environment reaches the clone.
// ---------------------------------------------------------------------------------------------
describe("probe: the person's git setup does not reach the clone", () => {
  test("the global attributes file ($XDG_CONFIG_HOME/git/attributes) does not change what is checked out", () => {
    const r = repos();
    const xdg = folder("xdg");
    mkdirSync(join(xdg, "git"));
    writeFileSync(join(xdg, "git", "attributes"), "* text eol=crlf\n");
    const target = folder("clone");
    const git = makeGit(target, {
      env: { ...gitEnv, XDG_CONFIG_HOME: xdg },
      allowLocalRemotes: true,
    });
    cloneBranch({ git, remote: r.remote, branch: "main", folder: target });
    expect(readFileSync(join(target, "alchemy.run.ts"), "utf8")).toBe(REVIEWED);
  });

  test("GIT_ALLOW_PROTOCOL in the environment does not undo protocol.file.allow=never", () => {
    const r = repos();
    const target = folder("clone");
    const git = makeGit(target, { env: { ...gitEnv, GIT_ALLOW_PROTOCOL: "file" } });
    expect(() => cloneBranch({ git, remote: r.remote, branch: "main", folder: target })).toThrow(
      /could not fetch/,
    );
  });

  test("GIT_SSL_NO_VERIFY and GIT_ALLOW_PROTOCOL are cleared from the git environment", () => {
    const cleaned = cleanGitEnvironment({
      PATH: "/usr/bin",
      GIT_SSL_NO_VERIFY: "1",
      GIT_ALLOW_PROTOCOL: "file:ext",
    });
    expect(cleaned).not.toHaveProperty("GIT_SSL_NO_VERIFY");
    expect(cleaned).not.toHaveProperty("GIT_ALLOW_PROTOCOL");
  });
});

// ---------------------------------------------------------------------------------------------
// 5. Ruling 1: the person's checkout supplies only the plan code, the typed answers and settings.
// ---------------------------------------------------------------------------------------------
describe("probe: nothing in the person's checkout is run", () => {
  test("the note about the checkout runs no filter from the checkout's own git configuration", () => {
    const r = repos();
    const marker = join(r.base, "filter-ran");
    writeFileSync(join(r.work, ".git", "info", "attributes"), "alchemy.run.ts filter=probe\n");
    sh(r.work, "config", "filter.probe.clean", `sh -c 'touch ${marker}; cat'`);
    // Same size as the committed content, so git must read the file (through the filter) to compare.
    writeFileSync(join(r.work, "alchemy.run.ts"), "export default 'REVIEWED';\n");
    checkoutNote({ git: makeGit(r.work, { env: gitEnv }), commit: r.commit, branch: "main" });
    expect(existsSync(marker), "git status in the checkout ran its clean filter").toBe(false);
  });

  test("the clone's frozen install does not run a vp from the checkout's node_modules/.bin", async () => {
    const base = folder("checkout");
    const checkoutBin = join(base, "node_modules", ".bin");
    const otherBin = folder("bin");
    mkdirSync(checkoutBin, { recursive: true });
    const marker = join(base, "checkout-vp-ran");
    writeFileSync(join(checkoutBin, "vp"), `#!/bin/sh\ntouch ${marker}\nexit 0\n`);
    writeFileSync(join(otherBin, "vp"), "#!/bin/sh\nexit 0\n");
    chmodSync(join(checkoutBin, "vp"), 0o755);
    chmodSync(join(otherBin, "vp"), 0o755);
    const ctx = makeContext({
      command: "apply",
      base: `${base}/`,
      overrides: { out: () => {}, err: () => {} },
    });
    const saved = process.env.PATH;
    // `vp run infra:apply` puts the checkout's node_modules/.bin first on PATH (checked by hand).
    process.env.PATH = `${checkoutBin}:${otherBin}:/usr/bin:/bin`;
    try {
      await ctx.installFrozen(folder("clone"));
    } finally {
      process.env.PATH = saved;
    }
    expect(existsSync(marker), "the checkout's vp installed the clone").toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------
// 6. Controls: these are expected to hold.
// ---------------------------------------------------------------------------------------------
describe("controls", () => {
  test("the person's plan and the apply's re-plan, both from the clone, give the same code", async () => {
    const plan = stackPlan([CREATE]);
    const ctx = makeApplyContext({ plans: [plan, plan, stackPlan([NOOP])] });
    expect((await outcome(() => runPlanFromClone([], ctx, "plan"))).exit).toBe(0);
    const printed = ctx.output
      .find((line) => line.startsWith("PLAN CODE: "))
      ?.slice("PLAN CODE: ".length);
    expect(printed).toBe(codeFor(plan));
    expect((await outcome(() => runApply(["--", printed], ctx))).exit).toBe(0);
    expect(ctx.output.at(-1)).toMatch(/^DONE: applied /);
  });

  test("one leading -- is accepted and a second refused, wherever --stack sits", () => {
    const code = "FSX3-1JKX-TGVQ";
    const id = "a".repeat(32);
    const rest = (argv) => takeStackFlag(argv).rest;
    expect(parseApplyArguments(rest(["--", code, "--allow-destroy", "--stack", "app"]))).toEqual({
      code,
      allowDestroy: true,
    });
    expect(parseApplyArguments(rest(["--stack", "app", "--", code]))).toEqual({
      code,
      allowDestroy: false,
    });
    expect(() => parseApplyArguments(rest(["--stack", "app", "--", "--", code]))).toThrow();
    expect(parseUnlockArguments(rest(["--", id, "--stack", "app"]))).toEqual({ lockId: id });
    expect(() => parseUnlockArguments(rest(["--", "--", id]))).toThrow();
    expect(parsePlanArguments(rest(["--", "--stage", "prod", "--json"]))).toEqual({
      stage: "prod",
      json: true,
    });
    expect(() => parsePlanArguments(rest(["--", "--", "--json"]))).toThrow();
  });

  test("the lock is the literal key locks/<stack>/<stage>.json in the export bucket", async () => {
    const plan = stackPlan([CREATE]);
    let keys = [];
    const ctx = makeApplyContext({
      plans: [plan, stackPlan([NOOP])],
      engineOptions: { onApply: () => (keys = [...ctx.bucket.objects.keys()]) },
    });
    expect((await outcome(() => runApply([codeFor(plan)], ctx))).exit).toBe(0);
    expect(keys.filter((key) => key.startsWith("locks/"))).toEqual(["locks/demo-app/prod.json"]);
  });

  test("a stack file without stackSettings is refused by the drift engine too", async () => {
    const log = [];
    const engine = fakeEngine({ plans: [stackPlan([NOOP])], log });
    const ctx = makeApplyContext({
      engine: {
        ...engine,
        plan: async (options) => ({ ...(await engine.plan(options)), stackSettings: undefined }),
      },
    });
    const result = await outcome(() => runPlanFromClone([], ctx, "drift"));
    expect(result.exit).toBe(3);
    expect(result.stop).toMatch(/stackSettings/);
  });
});
