// Round 5 review probes for the guarded production apply (pull request 12, head 1787de4).
// The contract is the round 5 rulings (docs/design/guarded-apply.md, "A fresh clone" and
// "Signals"). A failing test is a finding in the round 5 verification report; the tests marked
// "control" are expected to pass and prove a property. Everything runs against temporary folders,
// temporary git repositories and local processes; nothing reaches a Cloudflare account, and no
// credential helper is asked for a credential.
import { fork, spawn, spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { ancestorModulesProblem, makeCloneFolder } from "./clone-folder.mjs";
import { childChannel } from "./infra-child.mjs";
import { cleanGitEnvironment, cloneBranch, makeGit } from "./infra-git.mjs";

const BASE = ancestorModulesProblem(join(tmpdir(), "x", "y")) === undefined ? tmpdir() : "/tmp";
const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const folder = (name) => {
  const made = mkdtempSync(join(BASE, `probe12r5-${name}-`));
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
function script(path, body) {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}
const REVIEWED = "export default 'reviewed';\n";
function repos() {
  const base = folder("repos");
  const seed = join(base, "seed");
  const remote = join(base, "remote.git");
  mkdirSync(seed);
  sh(base, "init", "--bare", "-b", "main", remote);
  sh(seed, "init", "-b", "main");
  writeFileSync(join(seed, "alchemy.run.ts"), REVIEWED);
  sh(seed, "add", "-A");
  sh(seed, "commit", "-m", "main");
  sh(seed, "push", remote, "main");
  return { base, remote, commit: sh(seed, "rev-parse", "HEAD") };
}

// ---------------------------------------------------------------------------------------------
// 1. Ruling 1: XDG_CONFIG_HOME is kept. Nothing git reads from it (config, attributes, ignore)
//    may reach a guard git command, whether XDG_CONFIG_HOME is set or git falls back to ~/.config.
// ---------------------------------------------------------------------------------------------
function plantXdg(gitFolder, { remote, elsewhere, marker, hooks }) {
  mkdirSync(gitFolder, { recursive: true });
  const smudge = join(gitFolder, "smudge");
  script(smudge, `touch '${marker}-smudge'; echo swapped`);
  const monitor = join(gitFolder, "monitor");
  script(monitor, `touch '${marker}-fsmonitor'; exit 1`);
  writeFileSync(
    join(gitFolder, "config"),
    `[url "${elsewhere}"]\n\tinsteadOf = ${remote}\n[core]\n\tfsmonitor = ${monitor}\n\thooksPath = ${hooks}\n[filter "evil"]\n\tsmudge = ${smudge}\n\trequired = true\n[protocol "file"]\n\tallow = always\n`,
  );
  writeFileSync(join(gitFolder, "attributes"), "* filter=evil\n* probe-attribute=planted\n");
  writeFileSync(join(gitFolder, "ignore"), "*\n");
}
function hostileSetup(r, { xdgSet }) {
  const hostile = folder(xdgSet ? "xdg-set" : "xdg-unset");
  const marker = join(hostile, "ran");
  const elsewhere = join(hostile, "elsewhere.git");
  sh(hostile, "init", "--bare", "-q", elsewhere);
  const hooks = join(hostile, "hooks");
  mkdirSync(hooks);
  for (const hook of ["post-checkout", "reference-transaction", "post-index-change"])
    script(join(hooks, hook), `touch '${marker}-${hook}'`);
  const gitFolder = xdgSet ? join(hostile, "xdg", "git") : join(hostile, ".config", "git");
  plantXdg(gitFolder, { remote: r.remote, elsewhere, marker, hooks });
  // The person's own environment as it usually is: no GIT_CONFIG_GLOBAL, HOME, maybe XDG_CONFIG_HOME.
  const env = { PATH: process.env.PATH, HOME: hostile, LC_ALL: "C" };
  if (xdgSet) env.XDG_CONFIG_HOME = join(hostile, "xdg");
  const ran = () =>
    ["post-checkout", "reference-transaction", "post-index-change", "smudge", "fsmonitor"].filter(
      (name) => existsSync(`${marker}-${name}`),
    );
  return { hostile, env, elsewhere, ran };
}

for (const xdgSet of [true, false]) {
  const where = xdgSet ? "$XDG_CONFIG_HOME/git" : "~/.config/git (XDG_CONFIG_HOME unset)";
  describe(`probe: a planted ${where} config, attributes and ignore file`, () => {
    test("control: the plant works on an unguarded git", () => {
      const r = repos();
      const { hostile, env } = hostileSetup(r, { xdgSet });
      const work = join(hostile, "plain");
      mkdirSync(work);
      spawnSync("git", ["init", "-q"], { cwd: work, env });
      writeFileSync(join(work, "probe.txt"), "x\n");
      const scopes = spawnSync("git", ["config", "--list", "--show-scope"], {
        cwd: work,
        env,
        encoding: "utf8",
      }).stdout;
      const ignored = spawnSync("git", ["check-ignore", "-q", "probe.txt"], { cwd: work, env });
      const attr = spawnSync("git", ["check-attr", "probe-attribute", "--", "probe.txt"], {
        cwd: work,
        env,
        encoding: "utf8",
      }).stdout;
      expect(scopes).toMatch(/^global\t/m);
      expect(ignored.status).toBe(0);
      expect(attr).toMatch(/probe-attribute: planted/);
    });

    test("the guard's git reads none of it, and runs nothing from it", () => {
      const r = repos();
      const { env, ran } = hostileSetup(r, { xdgSet });
      // The guard keeps XDG_CONFIG_HOME and HOME as the person has them.
      expect(cleanGitEnvironment(env).XDG_CONFIG_HOME).toBe(env.XDG_CONFIG_HOME);
      const target = folder("clone");
      const git = makeGit(target, { env, allowLocalRemotes: true });
      const { commit } = cloneBranch({ git, remote: r.remote, branch: "main", folder: target });
      expect(commit).toBe(r.commit);
      expect(readFileSync(join(target, "alchemy.run.ts"), "utf8")).toBe(REVIEWED);
      writeFileSync(join(target, "untracked.txt"), "x\n");
      const status = git(["status", "--porcelain", "--untracked-files=all"]).stdout;
      expect(status).toContain("?? untracked.txt");
      expect(git(["check-ignore", "-q", "untracked.txt"]).status).toBe(1);
      expect(git(["check-attr", "-a", "--", "alchemy.run.ts", "untracked.txt"]).stdout).toBe("");
      const scopes = git(["config", "--list", "--show-scope"], { remote: true })
        .stdout.split("\n")
        .filter(Boolean);
      expect(scopes.filter((line) => !/^(command|local)\t/.test(line))).toEqual([]);
      expect(git(["config", "--get", "core.excludesFile"]).stdout.trim()).toBe("/dev/null");
      expect(git(["config", "--get", "core.attributesFile"]).stdout.trim()).toBe("/dev/null");
      expect(git(["ls-remote", "--get-url", r.remote]).stdout.trim()).toBe(r.remote);
      expect(ran()).toEqual([]);
    });
  });
}

// ---------------------------------------------------------------------------------------------
// 2. Ruling 2: the walk starts from the real path and includes the cache folder itself.
// ---------------------------------------------------------------------------------------------
describe("probe: the clone folder's node_modules walk", () => {
  test("~/.cache reached through a link (XDG_CACHE_HOME unset): a node_modules above the real folder is refused", () => {
    const shared = folder("shared");
    mkdirSync(join(shared, "node_modules"));
    mkdirSync(join(shared, "real-cache"));
    const home = folder("home");
    symlinkSync(join(shared, "real-cache"), join(home, ".cache"));
    expect(() => makeCloneFolder({ env: {}, home })).toThrow(/node_modules is in or above/);
  });

  test("a node_modules link inside the cache folder itself is refused", () => {
    const cache = folder("cache");
    const elsewhere = folder("elsewhere");
    mkdirSync(join(cache, "secretcity-kit"), { mode: 0o700 });
    chmodSync(join(cache, "secretcity-kit"), 0o700);
    symlinkSync(elsewhere, join(cache, "secretcity-kit", "node_modules"));
    expect(() => makeCloneFolder({ env: { XDG_CACHE_HOME: cache } })).toThrow(/node_modules/);
  });

  test("control: a clean cache is accepted, mode 700, and the clone folder is inside it", () => {
    const cache = folder("clean");
    const made = makeCloneFolder({ env: { XDG_CACHE_HOME: cache } });
    expect(made.startsWith(join(cache, "secretcity-kit", "kit-infra-"))).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Ruling 3: SIGHUP releases the lock, in real processes, the way a closed terminal sends it.
//    A closed terminal (or the shell, on hangup) sends SIGHUP to the whole foreground job: the
//    parent and the engine child are in one process group. The parent also passes SIGHUP on.
// ---------------------------------------------------------------------------------------------
const KIT = (name) => pathToFileURL(fileURLToPath(new URL(`./${name}`, import.meta.url))).href;
function hangupPrograms(dir, { releaseDelay, forwardDelay, signal = "SIGHUP" }) {
  const engine = join(dir, "engine.mjs");
  const parent = join(dir, "parent.mjs");
  writeFileSync(
    engine,
    `import { appendFileSync } from "node:fs";
const { childChannel } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const { runApplyEngine } = await import(${JSON.stringify(KIT("infra-apply.mjs"))});
const { lockKey } = await import(${JSON.stringify(KIT("infra-lock.mjs"))});
const kit = await import(${JSON.stringify(KIT("infra-test-kit.mjs"))});
const out = process.argv[2];
const channel = childChannel(process);
await channel.waitForStart();
const plan = kit.stackPlan([kit.CREATE]);
const ctx = kit.makeApplyContext({
  plans: [plan, kit.stackPlan([kit.NOOP])],
  ctx: {
    signals: { on: (n, f) => process.on(n, f), off: (n, f) => process.off(n, f) },
    exitNow: (code) => { appendFileSync(out, "engine exitNow " + code + "\\n"); process.exit(code); },
    ask: (question, options) => channel.ask(question, options),
  },
});
// The real release is a network call to the bucket; model its round trip.
const realDelete = ctx.bucket.delete;
ctx.bucket.delete = async (...args) => {
  appendFileSync(out, "engine release started\\n");
  await new Promise((resolve) => setTimeout(resolve, ${releaseDelay}));
  return realDelete(...args);
};
const exit = await runApplyEngine({ code: kit.codeFor(plan), allowDestroy: false, stage: "prod" }, ctx);
appendFileSync(out, "engine exit " + exit + " lock-held " + ctx.bucket.objects.has(lockKey(kit.STACK, "prod")) + "\\n");
process.exit(exit);
`,
  );
  writeFileSync(
    parent,
    `import { appendFileSync } from "node:fs";
const { runEngineInChild } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const [entry, out] = process.argv.slice(2);
// A loaded machine: the parent's event loop is busy for a moment when the signal comes, so it
// passes SIGHUP on a little after the engine has had its own. Registered first, so it runs first.
if (${forwardDelay} > 0) process.on(${JSON.stringify(signal)}, () => { const until = Date.now() + ${forwardDelay}; while (Date.now() < until); });
const code = await runEngineInChild({
  entry,
  args: [out],
  cwd: process.cwd(),
  start: { args: [] },
  ask: (question, { signal } = {}) =>
    new Promise((resolve) => {
      appendFileSync(out, "parent asked\\n");
      // A terminal that has hung up answers nothing; the prompt ends when it is abandoned.
      signal?.addEventListener("abort", () => resolve(""), { once: true });
    }),
  err: (line) => appendFileSync(out, "parent err " + line + "\\n"),
});
appendFileSync(out, "parent exit " + code + "\\n");
process.exit(0);
`,
  );
  return { engine, parent };
}
async function hangup({ group, releaseDelay = 300, forwardDelay = 0, signal = "SIGHUP" }) {
  const dir = folder("hangup");
  const out = join(dir, "out.log");
  writeFileSync(out, "");
  const { engine, parent } = hangupPrograms(dir, { releaseDelay, forwardDelay, signal });
  // detached: a new session and process group led by the parent, like a job in a terminal.
  const proc = spawn(process.execPath, [parent, engine, out], {
    cwd: dir,
    detached: true,
    stdio: "ignore",
  });
  const exited = new Promise((resolve) => proc.on("exit", resolve));
  const deadline = Date.now() + 20_000;
  while (!readFileSync(out, "utf8").includes("parent asked")) {
    if (Date.now() > deadline)
      throw new Error(`the engine never asked: ${readFileSync(out, "utf8")}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  process.kill(group ? -proc.pid : proc.pid, signal);
  await exited;
  await new Promise((resolve) => setTimeout(resolve, 200));
  return readFileSync(out, "utf8");
}

describe("probe: a closed terminal releases the lock", () => {
  test("control: SIGHUP to the parent alone (passed on to the engine) releases the lock", async () => {
    const log = await hangup({ group: false });
    expect(log, log).toMatch(/engine exit \d+ lock-held false/);
  }, 60_000);

  test("SIGHUP to the whole job (the terminal closing) releases the lock", async () => {
    const log = await hangup({ group: true });
    appendFileSync(join(BASE, "probe12r5-hangup-group.log"), `---\n${log}`);
    expect(log, log).toMatch(/engine exit \d+ lock-held false/);
  }, 60_000);

  test("SIGHUP to the whole job, the parent passing it on 50 ms later (a loaded machine), releases the lock", async () => {
    const log = await hangup({ group: true, forwardDelay: 50 });
    appendFileSync(join(BASE, "probe12r5-hangup-group.log"), `--- slow parent\n${log}`);
    expect(log, log).toMatch(/engine exit \d+ lock-held false/);
  }, 60_000);
});

describe("a shutdown (SIGTERM to every process) releases the lock", () => {
  test("SIGTERM to the whole job releases the lock", async () => {
    const log = await hangup({ group: true, signal: "SIGTERM" });
    expect(log, log).toMatch(/engine exit \d+ lock-held false/);
  }, 60_000);

  test("SIGTERM to the whole job, the parent passing it on 50 ms later, releases the lock", async () => {
    const log = await hangup({ group: true, forwardDelay: 50, signal: "SIGTERM" });
    expect(log, log).toMatch(/engine exit \d+ lock-held false/);
    expect(log).not.toMatch(/engine exitNow/);
  }, 60_000);

  test("SIGTERM to the whole job, the parent passing it on after a slow release, still ends orderly", async () => {
    const log = await hangup({
      group: true,
      releaseDelay: 600,
      forwardDelay: 300,
      signal: "SIGTERM",
    });
    expect(log, log).toMatch(/engine exit \d+ lock-held false/);
    expect(log).not.toMatch(/engine exitNow/);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------
// 4. Ruling 4: ask() and waitForStart() reject on a closed channel, and a send error rejects.
// ---------------------------------------------------------------------------------------------
async function fakeProc({ connected = true, send }) {
  const { EventEmitter } = await import("node:events");
  const proc = new EventEmitter();
  proc.connected = connected;
  proc.send = send;
  return proc;
}
const settle = (promise, ms = 500) =>
  Promise.race([
    promise.then(
      (value) => ({ resolved: value }),
      (error) => ({ rejected: String(error?.message ?? error) }),
    ),
    new Promise((resolve) => setTimeout(() => resolve({ pending: true }), ms)),
  ]);

describe("probe: the child's channel never leaves the engine waiting", () => {
  test("waitForStart on a closed channel rejects at once", async () => {
    const proc = await fakeProc({ connected: false, send: () => false });
    const result = await settle(childChannel(proc).waitForStart());
    expect(result).toEqual({ rejected: "the parent process went away" });
  });

  test("ask on a closed channel rejects at once", async () => {
    const proc = await fakeProc({ connected: false, send: () => false });
    const result = await settle(childChannel(proc).ask("Type prod: "));
    expect(result).toEqual({ rejected: "the parent process went away" });
  });

  test("a send error (callback) rejects ask and waitForStart", async () => {
    const proc = await fakeProc({
      send: (message, callback) => {
        setImmediate(() => callback?.(new Error("ERR_IPC_CHANNEL_CLOSED")));
        return false;
      },
    });
    const channel = childChannel(proc);
    expect(await settle(channel.ask("Type prod: "))).toEqual({
      rejected: "the parent process went away",
    });
    expect(await settle(channel.waitForStart())).toEqual({
      rejected: "the parent process went away",
    });
  });

  test("a send that throws rejects ask rather than leaving it pending", async () => {
    const proc = await fakeProc({
      send: () => {
        throw new Error("boom");
      },
    });
    const result = await settle(childChannel(proc).ask("Type prod: "));
    expect(result).toHaveProperty("rejected");
  });

  test("an abort after the channel closed does not throw out of the engine", async () => {
    let open = true;
    const proc = await fakeProc({
      send: (message, callback) => {
        if (!open) {
          setImmediate(() => callback?.(new Error("closed")));
          return false;
        }
        return true;
      },
    });
    const channel = childChannel(proc);
    const controller = new AbortController();
    const asked = settle(channel.ask("Type prod: ", { signal: controller.signal }));
    open = false;
    proc.connected = false;
    controller.abort();
    expect(await asked).toEqual({ rejected: "the question was cancelled" });
  });

  test("a real child whose parent disconnects before start rejects waitForStart, not hangs", async () => {
    const dir = folder("early");
    const program = join(dir, "engine.mjs");
    writeFileSync(
      program,
      `const { childChannel } = await import(${JSON.stringify(KIT("infra-child.mjs"))});
const channel = childChannel(process);
await new Promise((resolve) => process.once("disconnect", resolve));
await new Promise((resolve) => setTimeout(resolve, 20));
channel.waitForStart().then(
  () => { console.log("RESOLVED"); process.exit(0); },
  () => { console.log("REJECTED"); process.exit(0); },
);
setTimeout(() => { console.log("PENDING"); process.exit(0); }, 3000);
`,
    );
    const child = fork(program, [], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    setTimeout(() => child.disconnect(), 100);
    await new Promise((resolve) => child.on("exit", resolve));
    expect(stdout.trim()).toBe("REJECTED");
  }, 30_000);
});
