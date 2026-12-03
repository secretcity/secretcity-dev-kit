// Round 4 review probes for the guarded production apply (pull request 12, head fdb8f58).
// The contract is the round 3 rulings as the round 4 delta answers them (docs/design/guarded-apply.md,
// "A fresh clone"). A failing test is a finding in the round 4 verification report; the tests
// marked "control" are expected to pass and prove a property. Everything runs against temporary
// folders, temporary git repositories and local processes; nothing reaches a Cloudflare account,
// and no credential helper is asked for a credential.
import { fork, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { runApplyEngine } from "./infra-apply.mjs";
import { ancestorModulesProblem, makeCloneFolder } from "./clone-folder.mjs";
import { checkoutNote, cleanGitEnvironment, cloneBranch, makeGit } from "./infra-git.mjs";
import { lockKey } from "./infra-lock.mjs";
import { makeContext } from "./infra.mjs";
import {
  CREATE,
  NOOP,
  STACK,
  codeFor,
  fakeSignals,
  makeApplyContext,
  stackPlan,
} from "./infra-test-kit.mjs";

// A temporary folder with no node_modules above it (this checkout may sit under one).
const BASE = ancestorModulesProblem(join(tmpdir(), "x", "y")) === undefined ? tmpdir() : "/tmp";
const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
const folder = (name) => {
  const made = mkdtempSync(join(BASE, `probe12r4-${name}-`));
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
function script(path, body) {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
}
const hasGh = spawnSync("gh", ["--version"], { encoding: "utf8" }).status === 0;

// ---------------------------------------------------------------------------------------------
// 1. The fixed credential helper must work in the environment the guard gives git. The guard
//    sets XDG_CONFIG_HOME=/dev/null for every git command (round 4), and git passes that on to
//    `gh auth git-credential`. gh keeps its sign-in under $XDG_CONFIG_HOME/gh, so it cannot load
//    its configuration: an https remote that needs a sign-in (a private repository) cannot be
//    fetched, and the guard tells the person to run gh auth login, which does not help.
// ---------------------------------------------------------------------------------------------
describe("probe: the credential helper can reach the person's gh sign-in", () => {
  test("the helper is started with the person's gh configuration folder, not /dev/null", () => {
    const target = folder("cred");
    const bin = folder("fake-gh");
    const seen = join(bin, "seen");
    // A stand-in gh that records the configuration folder it would read and answers nothing.
    script(
      join(bin, "gh"),
      `printf 'XDG_CONFIG_HOME=%s GH_CONFIG_DIR=%s\\n' "$XDG_CONFIG_HOME" "$GH_CONFIG_DIR" > '${seen}'\ncat > /dev/null\nexit 0`,
    );
    const git = makeGit(target, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    git(["init", "-q", target]);
    git(["credential", "fill"], {
      input: "protocol=https\nhost=github.com\npath=owner/private-repo.git\n\n",
      remote: true,
    });
    const recorded = existsSync(seen) ? readFileSync(seen, "utf8") : "";
    expect(recorded, "the fixed helper was not run at all").not.toBe("");
    expect(
      recorded,
      "gh is started with XDG_CONFIG_HOME=/dev/null and no GH_CONFIG_DIR",
    ).not.toMatch(/XDG_CONFIG_HOME=\/dev\/null GH_CONFIG_DIR=\n/);
  });

  test.skipIf(!hasGh)(
    "the real gh can load its configuration in the guard's git environment",
    () => {
      // `gh config get` reads only gh's configuration; it asks for no credential and prints none.
      const result = spawnSync("gh", ["config", "get", "git_protocol"], {
        env: cleanGitEnvironment(process.env),
        encoding: "utf8",
      });
      expect(result.status, result.stderr).toBe(0);
    },
  );
});

// ---------------------------------------------------------------------------------------------
// 2. Ruling 8 (control): the engine child's PATH. The builder said it is not directly tested. This
//    runs the real `runEngine` port of makeContext, which forks the clone's tooling/kit/infra.mjs;
//    the stand-in engine records the PATH, folder and Node it was started with.
// ---------------------------------------------------------------------------------------------
describe("control: the engine child runs with the clone's tools, not the checkout's", () => {
  test("PATH is the clone's node_modules/.bin, then PATH without any node_modules/.bin", async () => {
    const checkout = folder("checkout");
    const clone = realpathSync(folder("clone"));
    mkdirSync(join(clone, "tooling", "kit"), { recursive: true });
    const record = join(clone, "engine-saw.json");
    writeFileSync(
      join(clone, "tooling", "kit", "infra.mjs"),
      `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(record)}, JSON.stringify({ path: process.env.PATH, cwd: process.cwd(), execPath: process.execPath, argv: process.argv.slice(2), connected: process.connected }));
process.disconnect();
`,
    );
    const ctx = makeContext({
      command: "plan",
      base: `${checkout}/`,
      overrides: { out: () => {}, err: () => {} },
    });
    const saved = process.env.PATH;
    process.env.PATH = `${checkout}/node_modules/.bin:${checkout}/tooling/kit/node_modules/.bin:/usr/bin:/bin`;
    let exit;
    try {
      exit = await ctx.runEngine({
        folder: clone,
        engineCommand: "plan-engine",
        stackKey: "app",
        start: { args: [], commit: "a".repeat(40), remote: "https://github.com/acme/demo-app" },
      });
    } finally {
      process.env.PATH = saved;
    }
    expect(exit).toBe(0);
    const saw = JSON.parse(readFileSync(record, "utf8"));
    expect(saw.path).toBe(`${clone}/node_modules/.bin:/usr/bin:/bin`);
    expect(realpathSync(saw.cwd)).toBe(clone);
    expect(saw.execPath).toBe(process.execPath);
    expect(saw.argv).toEqual(["plan-engine", "--stack", "app"]);
    expect(saw.connected).toBe(true);
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------
// 3. Ruling 5: "refused when any folder above the clone holds a node_modules". The check starts
//    one folder above the cache folder, so the cache folder's own node_modules is not looked at,
//    and the walk is by path, not by the real folder Node resolves from.
// ---------------------------------------------------------------------------------------------
describe("probe: a node_modules Node would reach from the clone", () => {
  test("a node_modules inside the cache folder itself (beside the clone) is refused", () => {
    const cache = folder("cache");
    mkdirSync(join(cache, "secretcity-kit", "node_modules"), { recursive: true, mode: 0o700 });
    chmodSync(join(cache, "secretcity-kit"), 0o700);
    expect(() => makeCloneFolder({ env: { XDG_CACHE_HOME: cache } })).toThrow(/node_modules/);
  });

  test("XDG_CACHE_HOME through a link: the node_modules above the real folder is refused", () => {
    const shared = folder("shared");
    mkdirSync(join(shared, "node_modules"));
    mkdirSync(join(shared, "real-cache"));
    const home = folder("home");
    symlinkSync(join(shared, "real-cache"), join(home, "cache-link"));
    // Node resolves a module by its real path, so the clone would load from shared/node_modules.
    expect(() => makeCloneFolder({ env: { XDG_CACHE_HOME: join(home, "cache-link") } })).toThrow(
      /node_modules/,
    );
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Ruling 2 and 3: a closed terminal, and a parent that has already gone when the engine asks.
// ---------------------------------------------------------------------------------------------
describe("probe: the engine gives the lock back however the person's terminal goes", () => {
  test("SIGHUP (the terminal closed) while the engine waits at the prompt releases the lock", async () => {
    const signals = fakeSignals();
    const plan = stackPlan([CREATE]);
    const ctx = makeApplyContext({
      plans: [plan, stackPlan([NOOP])],
      signals,
      ctx: {
        signals,
        ask: (question, { signal } = {}) =>
          new Promise((resolve, reject) => {
            signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            // The parent passes SIGHUP on to the engine (infra-child.mjs), and a closed terminal
            // sends it to the whole process group anyway.
            setTimeout(() => signals.emit("SIGHUP"), 10);
          }),
      },
    });
    const result = await Promise.race([
      runApplyEngine({ code: codeFor(plan), allowDestroy: false, stage: "prod" }, ctx).then(
        (exit) => ({ exit }),
      ),
      new Promise((resolve) => setTimeout(() => resolve({ unhandled: true }), 3000)),
    ]);
    // A real process with no SIGHUP handler ends here without its finally block: the lock stays.
    expect(result, "the engine has no SIGHUP handler").not.toEqual({ unhandled: true });
    expect(ctx.bucket.objects.has(lockKey(STACK, "prod"))).toBe(false);
  });

  test("a question asked after the parent has gone is rejected, not an uncaught error", async () => {
    const CHILD = pathToFileURL(fileURLToPath(new URL("./infra-child.mjs", import.meta.url))).href;
    const dir = folder("late-ask");
    const program = join(dir, "engine.mjs");
    writeFileSync(
      program,
      `const { childChannel } = await import(${JSON.stringify(CHILD)});
const channel = childChannel(process);
await channel.waitForStart();
process.on("disconnect", () => {
  // The engine was still planning when the parent went; now it reaches the prompt.
  setTimeout(() => {
    channel.ask("Type prod: ").then(
      () => { console.log("RESOLVED"); process.exit(0); },
      () => { console.log("REJECTED"); process.exit(0); },
    );
  }, 20);
});
`,
    );
    const child = fork(program, [], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("message", (message) => {
      if (message?.type === "ready") {
        child.send({ type: "start", args: [] });
        setTimeout(() => child.disconnect(), 50);
      }
    });
    const code = await new Promise((resolve) => child.on("exit", (exitCode) => resolve(exitCode)));
    expect({ code, stdout: stdout.trim() }, stderr).toEqual({ code: 0, stdout: "REJECTED" });
  }, 30_000);
});

// ---------------------------------------------------------------------------------------------
// 5. Controls for rulings 4 and 7: a hostile git setup in the person's environment and checkout.
// ---------------------------------------------------------------------------------------------
describe("control: the person's git setup does not reach the clone or run anything", () => {
  test("templates, global and system files, GIT_CONFIG_* and GIT_DIR change nothing", () => {
    const r = repos();
    const hostile = folder("hostile");
    const marker = join(hostile, "ran");
    const elsewhere = join(hostile, "elsewhere.git");
    sh(hostile, "init", "--bare", "-q", elsewhere);
    const tpl = join(hostile, "template");
    mkdirSync(join(tpl, "hooks"), { recursive: true });
    for (const hook of [
      "post-checkout",
      "reference-transaction",
      "pre-auto-gc",
      "post-index-change",
    ])
      script(join(tpl, "hooks", hook), `touch '${marker}-${hook}'`);
    writeFileSync(join(tpl, "config"), `[url "${elsewhere}"]\n\tinsteadOf = ${r.remote}\n`);
    const smudge = join(hostile, "smudge");
    script(smudge, `touch '${marker}-smudge'; echo swapped`);
    const monitor = join(hostile, "monitor");
    script(monitor, `touch '${marker}-fsmonitor'; exit 1`);
    writeFileSync(join(hostile, "attributes"), "* filter=evil\n");
    const config = `[url "${elsewhere}"]\n\tinsteadOf = ${r.remote}\n[core]\n\tfsmonitor = ${monitor}\n\thooksPath = ${join(tpl, "hooks")}\n\tattributesFile = ${join(hostile, "attributes")}\n[filter "evil"]\n\tsmudge = ${smudge}\n\trequired = true\n[init]\n\ttemplateDir = ${tpl}\n`;
    writeFileSync(join(hostile, "global"), config);
    writeFileSync(join(hostile, "system"), config);
    mkdirSync(join(hostile, "xdg", "git"), { recursive: true });
    writeFileSync(join(hostile, "xdg", "git", "config"), config);
    writeFileSync(join(hostile, "xdg", "git", "attributes"), "* filter=evil\n");
    writeFileSync(join(hostile, ".gitconfig"), config);
    const env = {
      ...gitEnv,
      HOME: hostile,
      XDG_CONFIG_HOME: join(hostile, "xdg"),
      GIT_CONFIG_GLOBAL: join(hostile, "global"),
      GIT_CONFIG_SYSTEM: join(hostile, "system"),
      GIT_CONFIG_NOSYSTEM: "0",
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${elsewhere}.insteadOf`,
      GIT_CONFIG_VALUE_0: r.remote,
      GIT_CONFIG_PARAMETERS: `'core.fsmonitor'='${monitor}'`,
      GIT_TEMPLATE_DIR: tpl,
      GIT_DIR: elsewhere,
      GIT_EXEC_PATH: join(hostile, "no-exec"),
    };
    const target = folder("clone");
    const git = makeGit(target, { env, allowLocalRemotes: true });
    const { commit } = cloneBranch({ git, remote: r.remote, branch: "main", folder: target });
    git(["status", "--porcelain"]);
    expect(commit).toBe(r.commit);
    expect(readFileSync(join(target, "alchemy.run.ts"), "utf8")).toBe(REVIEWED);
    const ran = [
      "post-checkout",
      "reference-transaction",
      "pre-auto-gc",
      "post-index-change",
      "smudge",
      "fsmonitor",
    ].filter((name) => existsSync(`${marker}-${name}`));
    expect(ran).toEqual([]);
    const scopes = git(["config", "--list", "--show-scope"]).stdout.split("\n").filter(Boolean);
    expect(scopes.filter((line) => !/^(command|local)\t/.test(line))).toEqual([]);
    expect(readFileSync(join(target, ".git", "config"), "utf8")).not.toContain("insteadOf");
  });

  test("the checkout note runs nothing from the checkout's own configuration", () => {
    const r = repos();
    const marker = join(r.base, "ran");
    const monitor = join(r.base, "monitor");
    script(monitor, `touch '${marker}-fsmonitor'; exit 1`);
    const hooks = join(r.base, "hooks");
    mkdirSync(hooks);
    for (const hook of ["reference-transaction", "post-index-change", "post-checkout"])
      script(join(hooks, hook), `touch '${marker}-${hook}'`);
    sh(r.work, "config", "core.fsmonitor", monitor);
    sh(r.work, "config", "core.hooksPath", hooks);
    sh(r.work, "config", "core.sshCommand", `touch '${marker}-ssh'`);
    writeFileSync(join(r.work, ".git", "info", "attributes"), "* filter=probe\n");
    sh(r.work, "config", "filter.probe.clean", `sh -c 'touch ${marker}-clean; cat'`);
    writeFileSync(join(r.work, "alchemy.run.ts"), "export default 'REVIEWED';\n");
    const note = checkoutNote({
      git: makeGit(r.work, { env: gitEnv }),
      commit: r.commit,
      branch: "main",
    });
    expect(note).toBeUndefined();
    const other = checkoutNote({
      git: makeGit(r.work, { env: gitEnv }),
      commit: "b".repeat(40),
      branch: "main",
    });
    expect(other).toMatch(/your checkout is at/);
    const ran = [
      "fsmonitor",
      "reference-transaction",
      "post-index-change",
      "post-checkout",
      "ssh",
      "clean",
    ].filter((name) => existsSync(`${marker}-${name}`));
    expect(ran).toEqual([]);
  });
});
