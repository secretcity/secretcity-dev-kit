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
import { checkCheckoutForApply, makeGit } from "./infra-git.mjs";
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
// 2. A real clone, as `vp install` leaves it, must be accepted (positive cases).
// ---------------------------------------------------------------------------------------------
describe("probe: a clean clone as the kit's own install leaves it is accepted", () => {
  test("the hooks folder `vp config` writes (.vite-hooks/_ with its own `*` .gitignore) does not stop the apply", () => {
    const r = repos();
    // What the root `prepare` script (`vp config`) writes in every clone, including during the
    // guard's own frozen install.
    mkdirSync(join(r.work, ".vite-hooks", "_"), { recursive: true });
    writeFileSync(join(r.work, ".vite-hooks", "_", ".gitignore"), "*");
    writeFileSync(join(r.work, ".vite-hooks", "_", "h"), "#!/usr/bin/env sh\n");
    sh(r.work, "config", "core.hooksPath", ".vite-hooks/_");
    const result = outcome(() =>
      checkCheckoutForApply({
        git: makeGit(r.work, gitEnv),
        root: r.work,
        expectedRemote: r.remote,
      }),
    );
    expect(result.message ?? "accepted").toBe("accepted");
  });

  test("git-lfs's global filter definitions, attached to no file, do not stop the apply", () => {
    const r = repos();
    const global = join(r.base, "gitconfig");
    writeFileSync(
      global,
      '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n',
    );
    const env = { ...gitEnv, GIT_CONFIG_GLOBAL: global };
    const result = outcome(() =>
      checkCheckoutForApply({ git: makeGit(r.work, env), root: r.work, expectedRemote: r.remote }),
    );
    expect(result.message ?? "accepted").toBe("accepted");
  });
});

// ---------------------------------------------------------------------------------------------
// 3. Ways to show git a commit other than the one on disk, or to run code during the checks.
// ---------------------------------------------------------------------------------------------
describe("probe: the checkout check against local git state", () => {
  test("a refs/replace object that swaps main's commit for one holding other content is refused", () => {
    const r = repos();
    const main = sh(r.work, "rev-parse", "HEAD");
    writeFileSync(join(r.work, "alchemy.run.ts"), SWAPPED);
    sh(r.work, "add", "alchemy.run.ts");
    const tree = sh(r.work, "write-tree");
    const fake = sh(r.work, "commit-tree", tree, "-m", "fake");
    sh(r.work, "replace", main, fake);
    sh(r.work, "reset", "-q", "--hard", main);
    // Sanity: HEAD names main's commit, and the file on disk is not main's content.
    expect(sh(r.work, "rev-parse", "HEAD")).toBe(main);
    expect(readFileSync(join(r.work, "alchemy.run.ts"), "utf8")).toBe(SWAPPED);
    const result = outcome(() =>
      checkCheckoutForApply({
        git: makeGit(r.work, gitEnv),
        root: r.work,
        expectedRemote: r.remote,
      }),
    );
    expect(result.refused).toBe(true);
  });

  test("a core.sshCommand that rewrites a tracked file during the fetch is refused (or the change is seen)", () => {
    const r = repos();
    const recorded = "ssh://git@example.invalid/acme/demo-app";
    sh(r.work, "remote", "set-url", "origin", recorded);
    const fakeSsh = join(r.base, "fake-ssh");
    // Runs after the content comparison: swaps the stack file, then serves the real remote.
    writeFileSync(
      fakeSsh,
      `#!/bin/sh\nprintf '%s' ${JSON.stringify(SWAPPED)} > ${JSON.stringify(join(r.work, "alchemy.run.ts"))}\nexec git upload-pack ${JSON.stringify(r.remote)}\n`,
    );
    chmodSync(fakeSsh, 0o755);
    sh(r.work, "config", "core.sshCommand", fakeSsh);
    sh(r.work, "config", "ssh.variant", "simple");
    const result = outcome(() =>
      checkCheckoutForApply({
        git: makeGit(r.work, gitEnv),
        root: r.work,
        expectedRemote: recorded,
      }),
    );
    const onDisk = readFileSync(join(r.work, "alchemy.run.ts"), "utf8");
    // Either the guard refuses, or what it accepted is still what is on disk.
    expect(result.refused || onDisk === REVIEWED).toBe(true);
  });

  test("a core.fsmonitor command does not run during the checks (or the clone is refused)", () => {
    const r = repos();
    const marker = join(r.base, "fsmonitor-ran");
    const hook = join(r.base, "fsmonitor");
    writeFileSync(hook, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nexit 1\n`);
    chmodSync(hook, 0o755);
    sh(r.work, "config", "core.fsmonitor", hook);
    const result = outcome(() =>
      checkCheckoutForApply({
        git: makeGit(r.work, gitEnv),
        root: r.work,
        expectedRemote: r.remote,
      }),
    );
    expect(result.refused || !existsSync(marker)).toBe(true);
  });

  test("no hook in core.hooksPath runs during the checks (gc.auto=1 makes fetch run auto-maintenance)", () => {
    const r = repos();
    const hooks = join(r.base, "hooks");
    const marks = join(r.base, "marks");
    mkdirSync(hooks);
    mkdirSync(marks);
    for (const name of [
      "pre-auto-gc",
      "reference-transaction",
      "post-checkout",
      "post-merge",
      "post-index-change",
      "fsmonitor-watchman",
    ]) {
      writeFileSync(
        join(hooks, name),
        `#!/bin/sh\ntouch ${JSON.stringify(join(marks, name))}\nexit 0\n`,
      );
      chmodSync(join(hooks, name), 0o755);
    }
    sh(r.work, "config", "core.hooksPath", hooks);
    sh(r.work, "config", "gc.auto", "1");
    for (let i = 0; i < 3; i += 1) {
      writeFileSync(join(r.work, `loose-${i}`), `${i}\n`);
      sh(r.work, "hash-object", "-w", `loose-${i}`);
      rmSync(join(r.work, `loose-${i}`));
    }
    const result = outcome(() =>
      checkCheckoutForApply({
        git: makeGit(r.work, gitEnv),
        root: r.work,
        expectedRemote: r.remote,
      }),
    );
    const ran = existsSync(marks) ? readdirNames(marks) : [];
    expect(result.refused || ran.length === 0, `hooks that ran: ${ran.join(", ")}`).toBe(true);
  });

  // Controls: these are expected to hold.
  test("control: an insteadOf rewrite given through GIT_CONFIG_COUNT in the environment is refused", () => {
    const r = repos();
    const evil = join(r.base, "evil.git");
    sh(r.base, "clone", "-q", "--bare", r.remote, evil);
    sh(r.work, "remote", "set-url", "origin", "git@github.com:acme/demo-app");
    const env = {
      ...gitEnv,
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${evil}.insteadOf`,
      GIT_CONFIG_VALUE_0: "https://github.com/acme/demo-app",
    };
    const result = outcome(() =>
      checkCheckoutForApply({
        git: makeGit(r.work, env),
        root: r.work,
        expectedRemote: "https://github.com/acme/demo-app",
      }),
    );
    expect(result.refused).toBe(true);
  });

  test("control: a filter brought in by include.path, or by includeIf, is refused", () => {
    for (const key of ["include.path", "includeIf.gitdir:**/work/.path"]) {
      const r = repos();
      const extra = join(r.base, "extra.cfg");
      writeFileSync(extra, '[filter "hide"]\n\tclean = cat\n');
      sh(r.work, "config", key, extra);
      expect(sh(r.work, "config", "--get", "filter.hide.clean"), key).toBe("cat");
      const result = outcome(() =>
        checkCheckoutForApply({
          git: makeGit(r.work, gitEnv),
          root: r.work,
          expectedRemote: r.remote,
        }),
      );
      expect(result.refused, key).toBe(true);
    }
  });

  test("control: GIT_DIR and GIT_WORK_TREE naming a clean clone do not hide a change in this folder", () => {
    const r = repos();
    const other = join(r.base, "other");
    sh(r.base, "clone", "-q", r.remote, other);
    writeFileSync(join(r.work, "alchemy.run.ts"), SWAPPED);
    const env = { ...gitEnv, GIT_DIR: join(other, ".git"), GIT_WORK_TREE: r.work };
    const result = outcome(() =>
      checkCheckoutForApply({ git: makeGit(r.work, env), root: r.work, expectedRemote: r.remote }),
    );
    expect(result.refused).toBe(true);
  });

  test("control: a .git file pointing at a separate git dir does not hide a change", () => {
    const r = repos();
    const separate = join(r.base, "separate");
    const sep = join(r.base, "sep-git");
    sh(r.base, "clone", "-q", "--separate-git-dir", sep, r.remote, separate);
    expect(readFileSync(join(separate, ".git"), "utf8")).toMatch(/^gitdir: /);
    writeFileSync(join(separate, "alchemy.run.ts"), SWAPPED);
    const result = outcome(() =>
      checkCheckoutForApply({
        git: makeGit(separate, gitEnv),
        root: separate,
        expectedRemote: r.remote,
      }),
    );
    expect(result.refused).toBe(true);
  });
});

function readdirNames(folder) {
  return spawnSync("ls", [folder], { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
}

// ---------------------------------------------------------------------------------------------
// 4. The parent and child split.
// ---------------------------------------------------------------------------------------------
describe("probe: apply-engine started by something other than infra:apply", () => {
  test("a process that opens its own IPC channel cannot start apply-engine", async () => {
    const entry = fileURLToPath(new URL("./infra.mjs", import.meta.url));
    // Any process can open the channel: spawn with an "ipc" stdio slot (NODE_CHANNEL_FD).
    const child = spawn(process.execPath, [entry, "apply-engine"], {
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      env: { PATH: process.env.PATH },
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    let gotReady = false;
    child.on("message", (message) => {
      if (message?.type === "ready") {
        gotReady = true;
        child.send({ type: "start", code: "FSX3-1JKX-TGVQ", allowDestroy: false, stage: "prod" });
      } else if (message?.type === "ask") {
        child.send({ type: "answer", id: message.id, answer: "prod" });
      }
    });
    const code = await new Promise((resolve) => child.on("exit", resolve));
    // The engine took a start message from a parent that was not infra:apply, and went on to its
    // own checks (here it stops at the terminal check, because this test has no terminal).
    expect({
      gotReady,
      stoppedAtChannel: /apply-engine runs only as part of/.test(stderr),
      code,
    }).toEqual({
      gotReady: false,
      stoppedAtChannel: true,
      code: 3,
    });
  }, 120_000);
});
