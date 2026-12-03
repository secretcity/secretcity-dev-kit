// Round 2 review probes for the guarded production apply (pull request 12, head b1e45dc).
// Each test states what the design note, its interface or the brief requires; a failing test is a
// finding in the round 2 verification report. Everything runs against temporary git repositories
// and local processes; nothing reaches a Cloudflare account.
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, test } from "vite-plus/test";
import { cloneBranch, makeGit } from "./infra-git.mjs";
import { parseApplyArguments, parsePlanArguments, parseUnlockArguments } from "./infra-guard.mjs";

const roots = [];
afterAll(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));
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

/** A bare remote with one commit on main, and a clone of it whose origin is the bare path. */
function repos() {
  const base = mkdtempSync(join(tmpdir(), "probe12r2-"));
  roots.push(base);
  const seed = join(base, "seed");
  const remote = join(base, "remote.git");
  const work = join(base, "work");
  mkdirSync(seed);
  sh(base, "init", "--bare", "-b", "main", remote);
  sh(seed, "init", "-b", "main");
  writeFileSync(join(seed, "alchemy.run.ts"), REVIEWED);
  writeFileSync(join(seed, ".gitignore"), "node_modules\n.env\n");
  sh(seed, "add", "-A");
  sh(seed, "commit", "-m", "main");
  sh(seed, "push", remote, "main");
  sh(base, "clone", "-q", remote, work);
  return { base, remote, work };
}
const outcome = (run) => {
  try {
    run();
    return { refused: false };
  } catch (error) {
    return { refused: error?.name === "Stop", message: String(error?.message ?? error) };
  }
};

// ---------------------------------------------------------------------------------------------
// 1. The documented command forms. `vp run <script> -- <args>` passes the `--` through
//    (checked by hand: a script printing process.argv receives ["--", "abc"]).
// ---------------------------------------------------------------------------------------------
describe("probe: the documented `vp run infra:* -- ...` forms", () => {
  test("vp run infra:unlock -- <lock id> (printed by every lock refusal) is accepted", () => {
    expect(() => parseUnlockArguments(["--", "a".repeat(32)])).not.toThrow();
  });
  test("vp run infra:apply -- <code> (the frozen interface's form) is accepted", () => {
    expect(() => parseApplyArguments(["--", "FSX3-1JKX-TGVQ"])).not.toThrow();
  });
  test("vp run infra:plan -- --stage prod (the frozen interface's form) is accepted", () => {
    expect(() => parsePlanArguments(["--", "--stage", "prod"])).not.toThrow();
  });
  test("control: two leading -- are still refused", () => {
    expect(() => parseApplyArguments(["--", "--", "FSX3-1JKX-TGVQ"])).toThrow();
  });
});

// ---------------------------------------------------------------------------------------------
// 2 and 3. Round 2 showed that no check could prove a working copy we do not control was clean.
//    The guarded commands now run from a fresh clone, so these probes assert the new behaviour: what
//    the person's checkout holds (an install's hooks folder, git-lfs filters, a replace ref, hooks,
//    a file monitor, an ssh command, GIT_* variables, a .git file) has no effect on what is applied.
// ---------------------------------------------------------------------------------------------
const cloneFor = (r, env = gitEnv) => {
  const target = mkdtempSync(join(tmpdir(), "probe12r2-clone-"));
  roots.push(target);
  const git = makeGit(target, { env, allowLocalRemotes: true });
  return {
    target,
    run: () => cloneBranch({ git, remote: r.remote, branch: "main", folder: target }),
  };
};
const mainCommit = (r) => sh(r.work, "rev-parse", "HEAD");
const appliedContent = (c) => readFileSync(join(c.target, "alchemy.run.ts"), "utf8");

describe("probe: the person's checkout has no effect on what is applied", () => {
  test("the hooks folder `vp config` writes, and git-lfs's global filters, do not matter", () => {
    const r = repos();
    mkdirSync(join(r.work, ".vite-hooks", "_"), { recursive: true });
    writeFileSync(join(r.work, ".vite-hooks", "_", ".gitignore"), "*");
    sh(r.work, "config", "core.hooksPath", ".vite-hooks/_");
    const global = join(r.base, "gitconfig");
    writeFileSync(global, '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\trequired = true\n');
    const c = cloneFor(r, { ...gitEnv, GIT_CONFIG_GLOBAL: global });
    expect(c.run().commit).toBe(mainCommit(r));
    expect(appliedContent(c)).toBe(REVIEWED);
  });

  test("a refs/replace object in the checkout does not swap what is applied", () => {
    const r = repos();
    const main = mainCommit(r);
    writeFileSync(join(r.work, "alchemy.run.ts"), SWAPPED);
    sh(r.work, "add", "alchemy.run.ts");
    const fake = sh(r.work, "commit-tree", sh(r.work, "write-tree"), "-m", "fake");
    sh(r.work, "replace", main, fake);
    const c = cloneFor(r);
    expect(c.run().commit).toBe(main);
    expect(appliedContent(c)).toBe(REVIEWED);
  });

  test("a core.sshCommand, core.fsmonitor and core.hooksPath in the checkout are never run", () => {
    const r = repos();
    const marks = join(r.base, "marks");
    mkdirSync(marks);
    const program = join(r.base, "program");
    writeFileSync(program, `#!/bin/sh\ntouch ${join(marks, "ran")}\nexit 1\n`);
    chmodSync(program, 0o755);
    for (const [key, value] of [
      ["core.sshCommand", program],
      ["core.fsmonitor", program],
      ["core.hooksPath", r.base],
      ["credential.helper", program],
      ["core.askPass", program],
    ])
      sh(r.work, "config", key, value);
    const c = cloneFor(r);
    expect(c.run().commit).toBe(mainCommit(r));
    expect(existsSync(join(marks, "ran"))).toBe(false);
  });

  test("an insteadOf, a filter, an include and GIT_CONFIG_COUNT in the environment are not read", () => {
    const r = repos();
    const evil = join(r.base, "evil.git");
    sh(r.base, "clone", "-q", "--bare", r.remote, evil);
    const extra = join(r.base, "extra.cfg");
    writeFileSync(extra, '[filter "hide"]\n\tclean = cat\n');
    sh(r.work, "config", "include.path", extra);
    const c = cloneFor(r, {
      ...gitEnv,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${evil}.insteadOf`,
      GIT_CONFIG_VALUE_0: r.remote,
    });
    expect(c.run().commit).toBe(mainCommit(r));
  });

  test("GIT_DIR and GIT_WORK_TREE naming another clone, and a .git file, do not change the clone", () => {
    const r = repos();
    const other = join(r.base, "other");
    sh(r.base, "clone", "-q", r.remote, other);
    writeFileSync(join(other, "alchemy.run.ts"), SWAPPED);
    const c = cloneFor(r, { ...gitEnv, GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other });
    expect(c.run().commit).toBe(mainCommit(r));
    expect(appliedContent(c)).toBe(REVIEWED);
  });

  test("a stale gc and a swapped stack file in the checkout during the fetch cannot reach the clone", () => {
    const r = repos();
    sh(r.work, "config", "gc.auto", "1");
    writeFileSync(join(r.work, "alchemy.run.ts"), SWAPPED);
    const c = cloneFor(r);
    expect(c.run().commit).toBe(mainCommit(r));
    expect(appliedContent(c)).toBe(REVIEWED);
  });
});

function readdirNames(folder) {
  return spawnSync("ls", [folder], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
}

// ---------------------------------------------------------------------------------------------
// 4. The parent and child split.
// ---------------------------------------------------------------------------------------------
describe("probe: apply-engine started by something other than infra:apply", () => {
  // Documented limit (docs/design/guarded-apply.md): the channel is not authentication. A process
  // that opens its own channel can start the engine; the engine then makes every check of its own
  // (here it stops at the terminal check, because this test has no terminal) and confirms nothing
  // it was not asked for.
  test("a process that opens its own channel gets only the engine's own checks", async () => {
    const entry = fileURLToPath(new URL("./infra.mjs", import.meta.url));
    const child = spawn(process.execPath, [entry, "apply-engine"], {
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      env: { PATH: process.env.PATH },
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    let asked = 0;
    child.on("message", (message) => {
      if (message?.type === "ready") {
        child.send({
          type: "start",
          args: ["FSX3-1JKX-TGVQ"],
          commit: "a".repeat(40),
          remote: "https://github.com/acme/demo-app",
        });
      } else if (message?.type === "ask") {
        asked += 1;
      }
    });
    const code = await new Promise((resolve) => child.on("exit", resolve));
    expect({ code, asked }).toEqual({ code: 3, asked: 0 });
    expect(stderr).toMatch(/^STOP: /m);
  }, 120_000);
});
